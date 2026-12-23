import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { PrismaClient } from '@prisma/client';
import { NEWS_NOW, sampleCandidates } from '../services/news/test-fixtures.js';
import { AnthropicPickerClient, billedUsd, pickTopStories, TOP_STORIES_PROMPT_VERSION, type PickerClient, type PicksOutput } from './top-stories.js';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
// A model name no real run uses, so the input hashes never match real rows.
const MODEL = 'test-model-top-stories';

function fakeClient(output: PicksOutput | Error) {
  const calls: Array<{ model: string; user: string }> = [];
  const client: PickerClient = {
    async pick(request) {
      calls.push({ model: request.model, user: request.user });
      if (output instanceof Error) throw output;
      return { output, model: request.model, inputTokens: 1200, outputTokens: 80, costUsd: 0.05 };
    },
  };
  return { client, calls };
}

test('a call is made only when its worst case fits the daily budget, and is counted from its start', { skip: !testDatabaseUrl }, async () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const model = `${MODEL}-budget`;
  // A day of its own, so no other test's calls count.
  const at = (hours: number) => new Date(Date.UTC(2031, 0, 1, hours));
  const cleanup = () => db.agentRun.deleteMany({ where: { agent: 'TOP_STORIES', model } });
  const spent = async (id: string | null) => ((await db.agentRun.findUniqueOrThrow({ where: { id: id! } })).input as { costUsd: number }).costUsd;
  const pick = (client: PickerClient, limit: number, dailyBudgetUsd: number, hours: number) =>
    pickTopStories(db, sampleCandidates(), { client, model, limit, dailyBudgetUsd, now: at(hours), log: () => {} });
  const picks: PicksOutput = { picks: [{ id: 'c1', topic: 'COURTS', stateCode: null, sameStoryAs: [] }] };
  try {
    await cleanup();
    const poor = fakeClient(picks);
    const refused = await pick(poor.client, 1, 0.5, 0);
    assert.deepEqual([refused.method, refused.agentRunId, poor.calls.length], ['RANKED', null, 0]);
    assert.match(refused.fallbackReason!, /AI budget of \$0\.50 a day has \$0\.50 left/);

    // While it runs it holds its worst case, then its real cost.
    let held = 0;
    const paid = await pick({ async pick(request) {
      held = ((await db.agentRun.findFirstOrThrow({ where: { model, status: 'RUNNING' } })).input as { costUsd: number }).costUsd;
      return fakeClient(picks).client.pick(request);
    } }, 1, 5, 0);
    assert(held > 1 && held < 5, String(held));
    assert.equal(await spent(paid.agentRunId), 0.05);

    // A lost call keeps its worst case, a retry adds to it, and a request that was turned away costs nothing.
    const lost = await pick(fakeClient(new Error('socket hang up')).client, 2, 5, 1);
    const worst = await spent(lost.agentRunId);
    assert(worst > 1);
    assert.match((await pick(fakeClient(picks).client, 3, worst + 0.05, 2)).fallbackReason!, /has \$0\.00 left/);
    const retried = await pick(fakeClient(picks).client, 2, 10, 3);
    assert.equal(retried.agentRunId, lost.agentRunId);
    assert.equal((await spent(retried.agentRunId)).toFixed(4), (worst + 0.05).toFixed(4));
    const overloaded = Anthropic.APIError.generate(529, { error: { message: 'Overloaded' } }, 'Overloaded', new Headers());
    assert.equal(await spent((await pick(fakeClient(overloaded).client, 4, 10, 4)).agentRunId), 0);

    // A day later, it no longer counts.
    assert.equal((await pick(fakeClient(picks).client, 5, 3, 28)).method, 'AI');
  } finally {
    await cleanup();
    await db.$disconnect();
  }
});

test('the cost covers a model that declined first, and one that is not listed counts at the highest price', () => {
  assert.equal(billedUsd('claude-opus-5-5', { input_tokens: 5000, output_tokens: 1500, iterations: null }), 0.05);
  const both = [{ type: 'message', model: 'claude-opus-5-5', input_tokens: 5000, output_tokens: 1500 }, { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 5000, output_tokens: 1500 }];
  assert.equal(billedUsd('claude-opus-4-8', { input_tokens: 5000, output_tokens: 1500, iterations: both }).toFixed(4), '0.1125');
  assert.equal(billedUsd('some-new-model', { input_tokens: 100_000, output_tokens: 0 }), 1);
});

test('the agent asks once and gives up after a few minutes', () => {
  const { client } = new AnthropicPickerClient('made-up') as unknown as { client: Anthropic };
  assert.deepEqual([client.maxRetries, client.timeout], [0, 300_000]);
});

test('the picker logs one agent run, reuses it for identical input, and falls back on failure', { skip: !testDatabaseUrl }, async () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const silent = () => {};
  try {
    await db.agentRun.deleteMany({ where: { agent: 'TOP_STORIES', model: { startsWith: MODEL } } });
    const candidates = sampleCandidates();
    const court = candidates.find((story) => story.outletCount === 3)!;
    const poll = candidates.find((story) => story.lead.headline.includes('poll'))!;
    const picks: PicksOutput = {
      picks: [
        { id: court.id, topic: 'COURTS', stateCode: null, sameStoryAs: [] },
        { id: poll.id, topic: 'POLLS', stateCode: 'PA', sameStoryAs: [] },
      ],
    };

    const first = fakeClient(picks);
    const result = await pickTopStories(db, candidates, { client: first.client, model: MODEL, limit: 10, dailyBudgetUsd: 1000, now: NEWS_NOW, log: silent });
    assert.equal(result.method, 'AI');
    assert.deepEqual(result.stories.map((story) => story.story.id), [court.id, poll.id]);
    assert.equal(first.calls.length, 1);
    assert(!first.calls[0].user.includes('undefined'));
    const run = await db.agentRun.findUniqueOrThrow({ where: { id: result.agentRunId! } });
    assert.equal(run.status, 'SUCCEEDED');
    assert.equal(run.promptVersion, TOP_STORIES_PROMPT_VERSION);
    assert.equal(run.inputTokens, 1200);
    // The stored input is a summary, never the articles.
    assert.deepEqual(run.input, { candidates: candidates.length, candidatesBeforeCut: candidates.length, articles: 7, limit: 10, window: '24h', costUsd: 0.05 });
    assert.deepEqual(run.rawOutput, picks);

    // Identical input: no model call, same picks, same run.
    const again = fakeClient(picks);
    const reused = await pickTopStories(db, candidates, { client: again.client, model: MODEL, limit: 10, dailyBudgetUsd: 1000, now: NEWS_NOW, log: silent });
    assert.equal(again.calls.length, 0);
    assert.equal(reused.reusedOutput, true);
    assert.equal(reused.agentRunId, result.agentRunId);

    // A failure is logged and the code ranking takes over.
    const failing = fakeClient(new Error('overloaded'));
    const fallback = await pickTopStories(db, candidates, { client: failing.client, model: `${MODEL}-2`, limit: 10, dailyBudgetUsd: 1000, now: NEWS_NOW, log: silent });
    assert.equal(fallback.method, 'RANKED');
    assert.match(fallback.fallbackReason!, /overloaded/);
    assert.equal(fallback.stories.length, 4);
    const failed = await db.agentRun.findUniqueOrThrow({ where: { id: fallback.agentRunId! } });
    assert.equal(failed.status, 'FAILED');

    // The SDK's own error quotes a key that was pasted with a line break in it.
    const logs: string[] = [];
    const quoted = await pickTopStories(db, candidates, { client: fakeClient(new Error('Headers.append: "Bearer made-up\\nkey-123456789" is an invalid header value')).client, model: `${MODEL}-2`, limit: 10, dailyBudgetUsd: 1000, now: NEWS_NOW, log: (line) => logs.push(line) });
    const stored = await db.agentRun.findUniqueOrThrow({ where: { id: quoted.agentRunId! } });
    for (const text of [quoted.fallbackReason!, stored.error!, ...logs]) {
      assert.match(text, /is an invalid header value/);
      assert(!/made-up|123456/.test(text), text);
    }

    // The failed run is retried in place on the next identical input.
    const retry = fakeClient(picks);
    const retried = await pickTopStories(db, candidates, { client: retry.client, model: `${MODEL}-2`, limit: 10, dailyBudgetUsd: 1000, now: NEWS_NOW, log: silent });
    assert.equal(retried.method, 'AI');
    assert.equal(retried.agentRunId, fallback.agentRunId);
    assert.equal(await db.agentRun.count({ where: { agent: 'TOP_STORIES', model: { startsWith: MODEL } } }), 2);

    // No client: ranked by code, nothing written.
    const off = await pickTopStories(db, candidates, { client: null, model: MODEL, limit: 10, dailyBudgetUsd: 1000, now: NEWS_NOW, log: silent });
    assert.equal(off.method, 'RANKED');
    assert.equal(off.agentRunId, null);
  } finally {
    await db.agentRun.deleteMany({ where: { agent: 'TOP_STORIES', model: { startsWith: MODEL } } });
    await db.$disconnect();
  }
});

#!/usr/bin/env tsx
/**
 * Compare Google News scrapers on Apify with the 2028 searches, before choosing one for the news job
 * (docs/plans/news_feature_planning.md 4.2). Scoring is in services/news/actor-test.ts.
 *
 * Without --run it only prints the searches and what they could cost. With --run it needs APIFY_TOKEN in backend/.env
 * and spends Apify credit, never more than --max-usd. It reads and writes no database.
 *
 * Usage:
 *   npm run test:news-actors                       # searches and costs; spends nothing
 *   npm run test:news-actors -- --run              # the test
 *   npm run test:news-actors -- --run --only=memo23/google-news-scraper --template=strict
 *   npm run test:news-actors -- --rescore=.local/news-actor-test/<run>   # score saved rows again, free
 *
 * Options: --results=6 (per search), --max-usd=2, --only=<actor>[,<actor>], --template=broad|strict,
 *          --field=<address of GET /api/v1/field/2028>
 */
import 'dotenv/config';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { FieldDataSchema } from '../features/presidential-field/contracts.js';
import { ACTORS, reportMarkdown, reviewCsv, runCap, scoreActor, testActors, listedCost, type ActorOutcome } from '../services/news/actor-test.js';
import { ApifyNewsClient, type NewsSearchResult } from '../services/news/apify-client.js';
import { buildElectionSearches, PERSON_TEMPLATES, type ElectionSearch, type PersonTemplate } from '../services/news/queries-2028.js';

/** Production's public list, so the test needs no local database. */
const DEFAULT_FIELD_URL = 'https://api-production-352107cf.up.railway.app/api/v1/field/2028';
const OUT_DIR = '.local/news-actor-test';

/** One actor's saved run: everything needed to score it again. */
interface Saved { actorId: string; at: string; seconds: number; perQuery: number; template: string; searches: ElectionSearch[]; result: NewsSearchResult }

class UsageError extends Error {}

function readOptions() {
  const { values } = parseArgs({
    options: {
      run: { type: 'boolean', default: false },
      results: { type: 'string', default: '6' },
      'max-usd': { type: 'string', default: '2' },
      only: { type: 'string' },
      template: { type: 'string', default: 'broad' },
      field: { type: 'string', default: DEFAULT_FIELD_URL },
      rescore: { type: 'string' },
    },
  });
  const perQuery = Number(values.results);
  if (!Number.isInteger(perQuery) || perQuery < 1 || perQuery > 100) throw new UsageError('--results must be a whole number from 1 to 100');
  const maxUsd = Number(values['max-usd']);
  if (!(maxUsd > 0 && maxUsd <= 20)) throw new UsageError('--max-usd must be more than 0 and at most 20');
  if (!Object.hasOwn(PERSON_TEMPLATES, values.template)) throw new UsageError(`--template must be ${Object.keys(PERSON_TEMPLATES).join(' or ')}`);
  const wanted = values.only?.split(',').map((id) => id.trim()).filter(Boolean);
  const unknown = wanted?.filter((id) => !ACTORS.some((actor) => actor.id === id)) ?? [];
  if (unknown.length > 0) throw new UsageError(`Unknown actor: ${unknown.join(', ')}. Known: ${ACTORS.map((actor) => actor.id).join(', ')}`);
  return {
    run: values.run, perQuery, maxUsd, template: values.template as PersonTemplate, fieldUrl: values.field, rescore: values.rescore,
    actors: wanted ? ACTORS.filter((actor) => wanted.includes(actor.id)) : ACTORS,
  };
}

async function readField(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`The list of who is running answered ${response.status} (${url})`);
  const field = FieldDataSchema.parse(((await response.json()) as { data?: unknown }).data);
  if (field.candidates.length === 0) throw new Error('The list of who is running is empty, so there are no names to search for');
  return field.candidates;
}

async function writeReports(dir: string, outcomes: ActorOutcome[], context: Parameters<typeof reportMarkdown>[1]) {
  await writeFile(join(dir, 'report.md'), reportMarkdown(outcomes, context));
  await writeFile(join(dir, 'articles.csv'), reviewCsv(outcomes));
  console.log(`\nReport:   ${join(dir, 'report.md')}\nArticles: ${join(dir, 'articles.csv')}  (fill in the last column by hand)`);
}

async function rescore(dir: string) {
  const files = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  if (files.length === 0) throw new UsageError(`No saved runs in ${dir}`);
  const saved = await Promise.all(files.map(async (name) => JSON.parse(await readFile(join(dir, name), 'utf8')) as Saved));
  const outcomes = saved.flatMap(({ actorId, at, seconds, perQuery, searches, result }): ActorOutcome[] => {
    const actor = ACTORS.find((entry) => entry.id === actorId);
    if (!actor) return [];
    const score = scoreActor(result.items, searches, perQuery, new Date(at));
    console.log(`${actorId}: ${score.passed ? 'passed' : 'did not pass'}`);
    return [{ actor, status: 'done', seconds, countedUsd: listedCost(actor, result.items.length), result, score }];
  });
  await writeReports(dir, outcomes, { searches: saved[0].searches.length, perQuery: saved[0].perQuery, template: saved[0].template, at: new Date(saved[0].at) });
}

async function main() {
  const options = readOptions();
  if (options.rescore) return rescore(options.rescore);

  const { actors, perQuery, maxUsd, template } = options;
  const searches = buildElectionSearches(await readField(options.fieldUrl), { template });
  console.log(`${searches.length} searches, up to ${perQuery} results each:`);
  for (const search of searches) console.log(`  ${search.query}`);
  console.log('\nListed cost if every search is full, and the cap Apify is given:');
  for (const actor of actors) {
    console.log(`  ${actor.id.padEnd(42)} $${listedCost(actor, searches.length * perQuery).toFixed(2)}   cap $${runCap(actor, searches.length, perQuery).toFixed(2)}`);
  }
  const caps = actors.reduce((sum, actor) => sum + runCap(actor, searches.length, perQuery), 0);
  console.log(`  ${'All together'.padEnd(42)} at most $${Math.min(caps, maxUsd).toFixed(2)} (limit $${maxUsd.toFixed(2)})`);
  if (!options.run) {
    console.log('\nNothing was sent to Apify. Add --run to spend the credit.');
    return;
  }

  const token = process.env.APIFY_TOKEN?.trim();
  if (!token) throw new UsageError('APIFY_TOKEN is not set. Add it to backend/.env');
  const startedAt = new Date();
  const dir = join(OUT_DIR, startedAt.toISOString().slice(0, 19).replace(/:/g, '-'));
  await mkdir(dir, { recursive: true });
  console.log('');
  const outcomes = await testActors({
    actors, searches, perQuery, maxUsd,
    clientFor: (actor) => new ApifyNewsClient({ token, actorId: actor.id, inputOverrides: actor.input }),
    onResult: async ({ actor, seconds, result }, at) => {
      if (!result) return;
      const saved: Saved = { actorId: actor.id, at: at.toISOString(), seconds, perQuery, template, searches, result };
      await writeFile(join(dir, `${actor.id.replace('/', '--')}.json`), JSON.stringify(saved, null, 2));
    },
  });
  await writeReports(dir, outcomes, { searches: searches.length, perQuery, template, at: startedAt });
  const total = outcomes.reduce((sum, outcome) => sum + outcome.countedUsd, 0);
  console.log(`Counted cost: $${total.toFixed(2)}. The Apify console has the exact figure.`);
  if (!outcomes.some((outcome) => outcome.score)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`❌ ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});

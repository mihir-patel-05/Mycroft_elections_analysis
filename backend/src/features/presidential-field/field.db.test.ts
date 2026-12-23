import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import type { Express } from 'express';
import type { FieldData } from './contracts.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
const testPollsUrl = testDatabase('TEST_POLLS_DATABASE_URL');
const ADMIN = 'field-test-admin';
const TOKEN = 'field-test-session';
const SOURCE = 'field-test';
/** Poll fixtures end around this day, far from any other test's, so nothing else falls in the 90 days. */
const NOW = new Date('2031-06-15T16:00:00Z');

// The routes read these when they are first imported, below.
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl;
process.env.POLLS_DATABASE_URL = testPollsUrl ?? '';
process.env.FEC_API_KEY = '';

interface Row { id: string; key: string; name: string; status: string; statusDate: string | null; notes: string | null; createdBy: string; updatedBy: string }
interface Envelope { data: FieldData; meta: { sources: Array<{ name: string; asOf: string | null }>; limitations: string[] } }

describe('the presidential field, with a database', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  const pollsDb = testPollsUrl ? new PollsPrismaClient({ datasources: { db: { url: testPollsUrl } } }) : null;
  let server: ReturnType<Express['listen']>;
  let base: string;
  let service: typeof import('./service.js');
  let contracts: typeof import('./contracts.js');
  let clearV1Cache: () => void;

  const clean = async () => {
    await db.presidentialCandidate.deleteMany({ where: { createdBy: ADMIN } });
    await pollsDb?.poll.deleteMany({ where: { source: SOURCE } });
  };
  const call = async <T = { error: string; candidate: Row }>(method: string, path: string, body?: unknown, token: string | null = TOKEN) => {
    const response = await fetch(`${base}${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { 'x-admin-key': token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as T, headers: response.headers };
  };
  const ADMIN_PATH = '/admin/presidential-field';
  const person = (name: string, rest = {}) => ({ name, party: 'D', status: 'DECLARED', sourceUrl: 'https://example.com/announcement', ...rest });
  const add = async (name: string, rest = {}) => {
    const answer = await call('POST', ADMIN_PATH, person(name, rest));
    assert.equal(answer.status, 201, answer.body.error);
    return answer.body.candidate;
  };
  const publicField = async () => {
    clearV1Cache();
    return call<Envelope>('GET', '/v1/field/2028', undefined, null);
  };

  before(async () => {
    const { default: express } = await import('express');
    const { adminPresidentialFieldRouter } = await import('../../routes/admin-presidential-field.routes.js');
    const { default: fieldRoutes } = await import('../../routes/field-v1.routes.js');
    const v1 = await import('../../utils/v1-http.js');
    service = await import('./service.js');
    contracts = await import('./contracts.js');
    clearV1Cache = v1.clearV1Cache;
    await clean();
    await db.adminUser.deleteMany({ where: { username: ADMIN } });
    await db.adminUser.create({
      data: { username: ADMIN, passwordHash: 'unused', sessions: { create: { tokenHash: createHash('sha256').update(TOKEN).digest('hex'), expiresAt: new Date(Date.now() + 3_600_000) } } },
    });
    const app = express();
    app.use(v1.cacheDefaults, express.json());
    app.use('/admin/presidential-field', adminPresidentialFieldRouter);
    app.use('/v1', fieldRoutes);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(clean);
  after(async () => {
    server?.close();
    await clean();
    await db.adminUser.deleteMany({ where: { username: ADMIN } });
    await Promise.all([db.$disconnect(), pollsDb?.$disconnect(), import('../../config/database.js').then(({ prisma }) => prisma.$disconnect())]);
  });

  test('every admin call needs a sign-in, and changes nothing without one', async () => {
    for (const [method, path] of [['GET', ''], ['GET', '/suggestions'], ['POST', ''], ['PATCH', '/x'], ['DELETE', '/x']]) {
      for (const token of [null, 'wrong']) {
        assert.equal((await call(method, `${ADMIN_PATH}${path}`, method === 'GET' ? undefined : person('Jane Doe'), token)).status, 401, `${method} ${path}`);
      }
    }
    assert.equal(await db.presidentialCandidate.count({ where: { key: 'jane-doe' } }), 0);
  });

  test('add, change and remove a person; the key stays and who did it is kept', async () => {
    const jane = await add('Jane Doe', { statusDate: '2026-12-01', notes: 'Private note', homeState: 'pa' });
    assert.deepEqual([jane.key, jane.statusDate, jane.createdBy, jane.updatedBy], ['jane-doe', '2026-12-01', ADMIN, ADMIN]);

    const renamed = await call('PATCH', `${ADMIN_PATH}/${jane.id}`, { name: 'Jane Q. Doe' });
    assert.deepEqual([renamed.status, renamed.body.candidate.name, renamed.body.candidate.key, renamed.body.candidate.statusDate], [200, 'Jane Q. Doe', 'jane-doe', '2026-12-01']);
    assert.equal((await call('PATCH', `${ADMIN_PATH}/${jane.id}`, { key: 'other' })).status, 400);

    // A new status needs its own link, and the old status's date does not carry over.
    const unlinked = await call('PATCH', `${ADMIN_PATH}/${jane.id}`, { status: 'WITHDRAWN' });
    assert.deepEqual([unlinked.status, unlinked.body.error], [400, 'Source link: Give the link the new status comes from']);
    const withdrawn = await call('PATCH', `${ADMIN_PATH}/${jane.id}`, { status: 'WITHDRAWN', sourceUrl: 'https://example.com/ends' });
    assert.deepEqual([withdrawn.status, withdrawn.body.candidate.status, withdrawn.body.candidate.statusDate], [200, 'WITHDRAWN', null]);

    assert.equal((await call('DELETE', `${ADMIN_PATH}/${jane.id}`)).status, 200);
    assert.equal((await call('DELETE', `${ADMIN_PATH}/${jane.id}`)).status, 404);
    assert.equal((await call('PATCH', `${ADMIN_PATH}/${jane.id}`, { notes: 'x' })).status, 404);
  });

  test('the same person twice, a second nominee and a used FEC ID are refused', async () => {
    await add('J.D. Alder', { party: 'R', status: 'NOMINEE', fecCandidateId: 'P80000001' });
    const twice = await call('POST', ADMIN_PATH, person('JD Alder', { party: 'R' }));
    assert.deepEqual([twice.status, twice.body.error], [409, 'J.D. Alder is already on the list. Edit that entry instead.']);
    const second = await call('POST', ADMIN_PATH, person('Bo Cedar', { party: 'R', status: 'NOMINEE' }));
    assert.deepEqual([second.status, second.body.error], [409, 'J.D. Alder is already this party\'s nominee. Change their status first.']);
    assert.equal((await call('POST', ADMIN_PATH, person('Bo Cedar', { fecCandidateId: 'P80000001' }))).status, 409);

    const bo = await add('Bo Cedar', { party: 'R' });
    assert.equal((await call('PATCH', `${ADMIN_PATH}/${bo.id}`, { status: 'NOMINEE', sourceUrl: 'https://example.com/n' })).status, 409);
    assert.equal((await call('PATCH', `${ADMIN_PATH}/${bo.id}`, { name: 'JD Alder' })).status, 409);
    // The other major party, and each of the smaller ones, can have its own.
    await add('Ann Fir', { status: 'NOMINEE' });
    await add('Dot Elm', { party: 'O', status: 'NOMINEE' });
    await add('Rae Pine', { party: 'O', status: 'NOMINEE' });

    const race = await Promise.all(['Sam Oak', 'Sam Oak'].map((name) => call('POST', ADMIN_PATH, person(name))));
    assert.deepEqual(race.map((answer) => answer.status).sort(), [201, 409]);
  });

  test('a bad entry is refused with the reason', async () => {
    const answer = await call('POST', ADMIN_PATH, person('Jane Doe', { sourceUrl: 'javascript:alert(1)', statusDate: '2026-02-30' }));
    assert.equal(answer.status, 400);
    assert.equal(answer.body.error, 'Date: Give a real date, as YYYY-MM-DD; Source link: Give a full web link, starting with https://');
    assert.equal((await call('GET', `${ADMIN_PATH}?cycle=2024`)).status, 400);
  });

  test('the public answer has no declined people and no admin details', async () => {
    await add('Ann Fir', { notes: 'Private note' });
    await add('Zed Alder', { party: 'R', status: 'EXPLORATORY', fecCandidateId: 'P80000009' });
    await add('Bo Cedar', { status: 'DECLINED' });
    const answer = await publicField();
    assert.equal(answer.status, 200);
    assert.match(answer.headers.get('cache-control')!, /s-maxage=30/);
    contracts.FieldDataSchema.parse(answer.body.data);
    const mine = answer.body.data.candidates.filter((candidate) => ['ann-fir', 'zed-alder', 'bo-cedar'].includes(candidate.key));
    assert.deepEqual(mine.map((candidate) => [candidate.key, candidate.status]), [['zed-alder', 'exploratory'], ['ann-fir', 'declared']]);
    const text = JSON.stringify(answer.body);
    for (const secret of ['Private note', ADMIN, 'P80000009', 'Bo Cedar', 'bo-cedar']) assert.ok(!text.includes(secret), secret);
    assert.ok(answer.body.meta.sources[0].asOf);

    const { body } = await call<{ candidates: Row[] }>('GET', `${ADMIN_PATH}?cycle=2028`);
    assert.ok(body.candidates.some((row) => row.key === 'bo-cedar'));
    assert.ok(body.candidates.some((row) => row.notes === 'Private note'));
    const other = await call('GET', '/v1/field/2024', undefined, null);
    assert.deepEqual([other.status, other.headers.get('cache-control')], [404, 'no-store']);
  });

  test('FEC suggestions without a key say so', async () => {
    const answer = await call<{ code: string }>('GET', `${ADMIN_PATH}/suggestions?cycle=2028`);
    assert.deepEqual([answer.status, answer.body.code], [503, 'NOT_CONFIGURED']);
  });

  test('the list still answers when polls are off or fail', async () => {
    await add('Ann Fir');
    const broken = new PollsPrismaClient({ datasources: { db: { url: 'postgresql://nobody@127.0.0.1:1/none' } }, log: [] });
    const logged = console.error;
    console.error = () => {};
    try {
      for (const polls of [null, broken]) {
        const { data, meta } = await service.fieldAnswer(db, polls, NOW);
        assert.deepEqual(data.polledFrom, { D: null, R: null });
        assert.ok(data.candidates.some((candidate) => candidate.key === 'ann-fir'));
        assert.equal(meta.sources.length, 1);
        assert.match(meta.limitations[0], /could not be read/);
      }
    } finally {
      console.error = logged;
      await broken.$disconnect();
    }
  });

  test('polled people come from recent national published primary polls only', { skip: !testPollsUrl }, async () => {
    let id = 0;
    const poll = (choices: string[], rest = {}) => pollsDb!.poll.create({
      data: {
        source: SOURCE, externalId: `field-${id += 1}`, pollType: 'presidential-primary', subject: '2028 Democratic', pollster: 'Example Polling', sponsors: [],
        endDate: new Date('2031-06-01'), population: 'RV', status: 'PUBLISHED', raw: {}, contentHash: String(id), ...rest,
        answers: { create: choices.map((choice, sortOrder) => ({ choice, pct: 10, sortOrder })) },
      },
    });
    const field = async () => (await service.fieldAnswer(db, pollsDb, NOW));
    assert.deepEqual((await field()).data.polledFrom, { D: 0, R: 0 });

    await poll(['J.D. Alder', 'Bo Cedar', 'Undecided']);
    await poll(['JD Alder', 'Bo Cedar', 'Undecided'], { endDate: new Date('2031-03-17') });
    await poll(['JD Alder', 'Undecided']);
    // None of these count: a day too old, by state, waiting for review, another subject, another type.
    for (const rest of [
      { endDate: new Date('2031-03-16') }, { state: 'NH' }, { status: 'NEEDS_REVIEW' as const }, { subject: '2028 New Hampshire Democratic' }, { pollType: 'approval' },
    ]) await poll(['Sam Oak'], rest);

    const { data, meta } = await field();
    contracts.FieldDataSchema.parse(data);
    const polled = (answer: { data: FieldData }) => answer.data.candidates.filter((candidate) => candidate.status === 'polled');
    assert.deepEqual(data.polledFrom, { D: 3, R: 0 });
    assert.deepEqual(polled({ data }), [
      { key: 'jd-alder', name: 'JD Alder', party: 'D', status: 'polled', statusDate: null, homeState: null, sourceUrl: null },
      { key: 'bo-cedar', name: 'Bo Cedar', party: 'D', status: 'polled', statusDate: null, homeState: null, sourceUrl: null },
    ]);
    assert.deepEqual([meta.sources[1].name, meta.sources[1].asOf], ['VoteHub', '2031-06-01']);
    assert.deepEqual(meta.limitations, ['Fewer than 3 recent national Republican primary polls, so nobody is added from them.']);

    // The admin's entry wins: declined hides the person, declared replaces the polled entry.
    await add('J. D. Alder', { status: 'DECLINED' });
    const bo = await add('Bo Cedar');
    await call('PATCH', `${ADMIN_PATH}/${bo.id}`, { name: 'Robert Cedar' });
    const after = await field();
    assert.deepEqual(polled(after), []);
    assert.ok(!JSON.stringify(after).includes('Alder'));
  });
});

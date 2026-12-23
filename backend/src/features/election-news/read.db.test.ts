import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { PrismaClient, type IngestionRunStatus } from '@prisma/client';
import type { Express } from 'express';
import { groupStories } from '../../services/news/stories.js';
import { article as found } from '../../services/news/test-fixtures.js';
import { MAX_STORIES, News2028DataSchema, newsQuery, type News2028Data, type NewsPerson, type Relation, type RunMetadata } from './contracts.js';
import { labelArticle } from './label.js';
import { answerPlace, keptWindow, news2028Answer } from './read.js';
import { testDatabase } from '../../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
// The route reads these when it is first imported, below.
process.env.DATABASE_URL = testDatabaseUrl || process.env.DATABASE_URL || 'postgresql://unused:unused@localhost:5432/unused';
process.env.NEWS_2028_ENABLED = 'true';

const SOURCE = 'election-news-read-test';
const NOW = new Date('2027-05-10T16:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const JANE: NewsPerson = { key: 'jane-example', name: 'Jane Example', party: 'D' };
const JOHN: NewsPerson = { key: 'john-sample', name: 'John Sample', party: 'R' };
const ANN: NewsPerson = { key: 'ann-zeta', name: 'Ann Zeta', party: 'D' };

test('with a longest gap, the same headline weeks apart is two stories; without one it is one', () => {
  const headline = 'New poll shows the presidential primary tightening';
  const articles = [found('one', headline, 200), found('two', headline, 160), found('three', headline, 100), found('four', headline, 1)];
  const outlets = (options?: { maxGapHours: number }) => groupStories(articles, options).map((story) => story.articles.map((article) => article.outlet));
  assert.deepEqual(outlets({ maxGapHours: 48 }), [['One', 'Two'], ['Three'], ['Four']]);
  assert.deepEqual(outlets(), [['One', 'Two', 'Three', 'Four']]);
});

test('answers for people in the news are kept apart and reused; made-up names share one place and are not', () => {
  const place = (query: Partial<Record<'days' | 'person' | 'topic' | 'about', string>>) => answerPlace(newsQuery.parse(query), [JANE, JOHN]);
  const kept = [{}, { days: '30' }, { person: JANE.key }, { person: JOHN.key }, { person: JANE.key, days: '30' }, { person: JANE.key, topic: 'polls' }, { person: JANE.key, about: '2028' }].map(place);
  assert.equal(new Set(kept.map(({ key }) => key)).size, kept.length);
  assert(kept.every(({ ttlMs }) => ttlMs === 60_000));
  assert.deepEqual(place({ person: 'nobody-one' }), place({ person: 'nobody-two', days: '30' }));
  assert.equal(place({ person: 'nobody-one' }).ttlMs, 0);
});

describe('the news route, over HTTP', () => {
  let server: ReturnType<Express['listen']>;
  let base: string;
  let settings: { NEWS_2028_ENABLED: boolean; APIFY_TOKEN?: string; APIFY_NEWS_ACTOR_ID?: string };
  before(async () => {
    const { default: express } = await import('express');
    const { default: router } = await import('../../routes/news-2028-v1.routes.js');
    settings = (await import('../../config/env.js')).env;
    const app = express();
    app.use('/v1', router);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/news`;
  });
  after(async () => {
    server.close();
    await (await import('../../config/database.js')).prisma.$disconnect();
  });
  const get = async (path: string, headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}${path}`, { headers });
    const text = await response.text();
    return { status: response.status, cache: response.headers.get('cache-control'), etag: response.headers.get('etag'), body: text ? JSON.parse(text) : null };
  };

  test('a bad filter, another year and the off switch are refused in words, and never kept', async () => {
    for (const [query, message] of [['days=2', /days must be 1, 7 or 30/], ['topic=sports', /topic must be one of campaign/], ['person=Jane%20Doe', /person must be a key/], ['about=2024', /about can only be 2028/]] as const) {
      const answer = await get(`/2028?${query}`);
      assert.deepEqual([answer.status, answer.cache], [400, 'no-store'], query);
      assert.match(answer.body.error, message);
    }
    assert.deepEqual(await get('/2024').then(({ status, cache }) => [status, cache]), [404, 'no-store']);
    settings.NEWS_2028_ENABLED = false;
    try {
      const off = await get('/2028');
      assert.deepEqual([off.status, off.cache, off.body], [404, 'no-store', { error: 'News about the 2028 race is turned off' }]);
    } finally {
      settings.NEWS_2028_ENABLED = true;
    }
  });

  test('before the first search, it waits for the Apify settings and then for the search', { skip: !testDatabaseUrl }, async () => {
    const stateFor = async (path: string) => (await get(path)).body.data.collection.state;
    const { APIFY_TOKEN, APIFY_NEWS_ACTOR_ID } = settings;
    try {
      // Different filters, so the second answer is not the first one kept.
      Object.assign(settings, { APIFY_TOKEN: undefined, APIFY_NEWS_ACTOR_ID: 'test/actor' });
      assert.equal(await stateFor('/2028?topic=money'), 'pending');
      settings.APIFY_TOKEN = 'made-up';
      assert.equal(await stateFor('/2028?topic=courts'), 'never');
    } finally {
      Object.assign(settings, { APIFY_TOKEN, APIFY_NEWS_ACTOR_ID });
    }
  });

  test('a good request is public, revalidates, and never mixes up two people', { skip: !testDatabaseUrl }, async () => {
    const answer = await get('/2028?days=30&about=2028');
    assert.equal(answer.status, 200);
    assert.match(answer.cache!, /s-maxage=300/);
    assert.deepEqual(News2028DataSchema.parse(answer.body.data).filters, { days: 30, person: null, topic: null, aboutOnly: true });
    assert.equal((await get('/2028?about=2028&days=30', { 'if-none-match': answer.etag! })).status, 304);
    const people = await Promise.all(['nobody-one', 'nobody-two'].map((person) => get(`/2028?person=${person}`)));
    assert.deepEqual(people.map(({ status, body }) => [status, body.data.filters.person, body.data.overall.total]), [[200, 'nobody-one', 0], [200, 'nobody-two', 0]]);
  });
});

describe('the news answer, with a database', { skip: !testDatabaseUrl }, () => {
  const db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
  let sourceId: string;
  let runId: string;
  let rawArtifactId: string;

  const metadata = (rest: Partial<RunMetadata> = {}): RunMetadata => ({
    actorId: 'test/actor', searches: [], people: [JANE, JOHN], peopleFromLastRun: false, days: 1, perSearch: 12, wantedPerSearch: 12, costUsd: 0.1, costEstimated: false,
    apifyRunId: null, incomplete: false, rejected: {}, newArticles: 0, labels: { ABOUT: 0, MAYBE: 0, NOT_RELATED: 0 }, labelledBy: 'CODE', aiProblem: null, ...rest,
  });
  const run = (status: IngestionRunStatus, hours: number, details: object = metadata(), errorSummary?: string) => db.ingestionRun.create({
    data: { sourceId, status, parserVersion: 'test', startedAt: hoursAgo(hours + 0.1), completedAt: hoursAgo(hours), metadata: details, errorSummary },
  });
  interface Label { relation?: Relation; people?: NewsPerson[]; parties?: Array<'D' | 'R' | 'O'>; isHidden?: boolean; topic?: 'CAMPAIGN' | 'POLLS' }
  const labelRow = ({ people = [], parties = [...new Set(people.map((person) => person.party))], relation = 'ABOUT', topic = 'CAMPAIGN', isHidden = false }: Label) => ({
    relation, topic, isHidden, parties, people: people.map((person) => ({ ...person })), source: 'CODE' as const, version: 'test',
  });
  /** Labels are given oldest first. */
  const article = async (outlet: string, headline: string, hours: number, ...labels: Label[]) => {
    const { queries, ...row } = found(outlet, headline, hours, { now: NOW });
    const id = `${SOURCE}:${row.id}`;
    await db.electionNewsArticle.create({ data: { ...row, id, cycle: 2028, queries, snippet: 'Private summary', ingestionRunId: runId, rawArtifactId } });
    for (const label of labels) await db.electionNewsLabel.create({ data: { ...labelRow(label), articleId: id } });
    return id;
  };
  const answer = (query: Record<string, string> = {}) => news2028Answer(db, newsQuery.parse(query), NOW, SOURCE);
  const headlines = ({ democratic, republican, overall }: News2028Data) => [democratic, republican, overall].map((section) => section.stories.map((story) => story.headline));

  const clean = async () => {
    const source = { source: { key: SOURCE } };
    await db.electionNewsArticle.deleteMany({ where: { ingestionRun: source } });
    await db.rawArtifact.deleteMany({ where: source });
    await db.ingestionRun.deleteMany({ where: source });
    await db.dataSource.deleteMany({ where: { key: SOURCE } });
  };
  beforeEach(async () => {
    await clean();
    sourceId = (await db.dataSource.create({ data: { key: SOURCE, name: 'Test', type: 'OTHER', attributionText: 'Test' } })).id;
    // Holds the articles, and is never one of the runs under test.
    runId = (await db.ingestionRun.create({ data: { sourceId, status: 'RUNNING', parserVersion: 'test' } })).id;
    rawArtifactId = (await db.rawArtifact.create({ data: { sourceId, ingestionRunId: runId, storageKey: 'test', contentSha256: 'test' } })).id;
  });
  after(async () => {
    await clean();
    await db.$disconnect();
  });

  test('stories go to the party they are about, newest first, and read the same with the parties swapped', async () => {
    const swap = (person: NewsPerson): NewsPerson => ({ ...person, party: person.party === 'D' ? 'R' : 'D' });
    const read = async (turn: (person: NewsPerson) => NewsPerson) => {
      await article('one', 'Example opens a campaign office', 5, { people: [turn(JANE)] });
      await article('two', 'Example speaks at a farm fair', 2, { people: [turn(JANE)], relation: 'MAYBE' });
      await article('three', 'Sample hires a finance chief', 3, { people: [turn(JOHN)] });
      await article('four', 'Rivals agree on debate rules', 4, { people: [turn(JOHN), turn(ANN)] });
      await article('five', 'States weigh earlier voting days', 6, { parties: [] });
      await article('six', 'Third party picks a convention city', 7, { parties: ['O'] });
      const { data } = await answer();
      News2028DataSchema.parse(data);
      await db.electionNewsArticle.deleteMany({ where: { ingestionRunId: runId } });
      return data;
    };
    const usual = await read((person) => person);
    assert.deepEqual(headlines(usual), [
      ['Example speaks at a farm fair', 'Example opens a campaign office'], ['Sample hires a finance chief'],
      ['Rivals agree on debate rules', 'States weigh earlier voting days', 'Third party picks a convention city'],
    ]);
    assert.deepEqual(usual.overall.stories[0].people, [JOHN, ANN], 'people are by last name, not by party');
    const swapped = await read(swap);
    const swapPeople = <T extends { people: NewsPerson[] }>(item: T) => ({ ...item, people: item.people.map(swap) });
    const swapSection = (section: News2028Data['overall']) => ({ ...section, stories: section.stories.map(swapPeople) });
    assert.deepEqual(swapped, swapPeople({
      ...usual, democratic: swapSection(usual.republican), republican: swapSection(usual.democratic), overall: swapSection(usual.overall),
    }));
  });

  test('one event is one story: the earliest leads, and it is about the race and the people of any article in it', async () => {
    const lead = await article('one', 'Example and rivals meet for first Iowa debate', 10, { people: [JANE], relation: 'MAYBE', topic: 'POLLS' });
    await article('two', 'Example and rivals meet for first Iowa debate tonight', 9, { people: [JANE, ANN] });
    await article('one', 'Example, rivals meet for first Iowa debate', 8, { people: [JANE] });
    for (const [index, outlet] of ['three', 'four', 'five', 'six'].entries()) await article(outlet, 'Example and rivals meet for first Iowa debate', 7 - index, { people: [JANE] });
    // The same words, but its newest label hides it, or says it is not related.
    await article('hidden', 'Example and rivals meet for first Iowa debate', 7, { people: [JOHN] }, { people: [JOHN], isHidden: true });
    await article('unrelated', 'Example and rivals meet for first Iowa debate', 7, { people: [JOHN] }, { people: [JOHN], relation: 'NOT_RELATED' });

    const body = await answer();
    const [story] = body.data.democratic.stories;
    assert.deepEqual([body.data.democratic.total, body.data.republican.total, body.data.overall.total], [1, 0, 0]);
    assert.deepEqual([story.id, story.outlet, story.relation, story.topic, story.isOpinion, story.outletCount], [lead, 'One', 'about', 'polls', null, 6]);
    assert.deepEqual(story.people, [JANE, ANN]);
    assert.deepEqual(story.alsoCoveredBy.map((other) => other.outlet), ['Two', 'Three', 'Four', 'Five']);
    assert.equal(body.data.collection.leftOut, 2);
    for (const secret of ['hidden', 'unrelated', 'Hidden', 'Unrelated', 'Private summary', JOHN.key]) assert.ok(!JSON.stringify(body).includes(secret), secret);

    await db.electionNewsLabel.create({ data: { ...labelRow({ people: [JANE], isHidden: true }), articleId: lead } });
    const after = (await answer()).data;
    assert.deepEqual([after.democratic.stories[0].outlet, after.collection.leftOut], ['Two', 3], 'a hidden lead gives way to the next article');
  });

  test('the same words about someone else, or the other party, are another story, whichever party comes first', async () => {
    const BO: NewsPerson = { key: 'bo-third', name: 'Bo Third', party: 'D' };
    const NOBODY = (...parties: Array<'D' | 'R'>): Label => ({ people: [], parties });
    /** Each story's outlets, by section, oldest first. */
    const grouped = async (turn: boolean, rows: Array<[outlet: string, headline: string, label: Label]>) => {
      const other = (party: 'D' | 'R' | 'O') => (!turn || party === 'O' ? party : party === 'D' ? 'R' : 'D');
      for (const [index, [outlet, headline, { people = [], parties }]] of rows.entries()) {
        await article(outlet, headline, 40 - index * 5, { people: people.map((person) => ({ ...person, party: other(person.party) })), parties: parties?.map(other) });
      }
      const { data } = await answer();
      await db.electionNewsArticle.deleteMany({ where: { ingestionRunId: runId } });
      const lists = [data.democratic, data.republican, data.overall].map((section) => section.stories.map((story) => [story.outlet, ...story.alsoCoveredBy.map((also) => also.outlet)].join('+')).reverse());
      return turn ? [lists[1], lists[0], lists[2]] : lists;
    };
    const launch = (name: string) => `${name} launches 2028 presidential campaign`;
    for (const turn of [false, true]) {
      const check = async (rows: Parameters<typeof grouped>[1], expected: string[][]) => assert.deepEqual(await grouped(turn, rows), expected, `turned: ${turn}`);
      await check([['one', launch('John Sample'), { people: [JOHN] }], ['two', launch('Jane Example'), { people: [JANE] }]], [['Two'], ['One'], []]);
      await check([['one', launch('Jane Example'), { people: [JANE] }], ['one', launch('John Sample'), { people: [JOHN] }], ['one', launch('Ann Zeta'), { people: [ANN] }]], [['One', 'One'], ['One'], []]);
      // An article that names nobody, or one that names both, does not join two people's stories.
      await check([
        ['one', launch('John Sample'), { people: [JOHN] }], ['two', launch('Candidate'), NOBODY()], ['three', launch('Jane Example'), { people: [JANE] }],
        ['four', launch('Jane Example'), { people: [JANE] }], ['five', launch('John Sample'), { people: [JOHN] }],
      ], [['Three+Four'], ['One+Two+Five'], []]);
      await check([['one', launch('Jane Example'), { people: [JANE] }], ['two', launch('Jane Example, Ann Zeta'), { people: [JANE, ANN] }], ['three', launch('Ann Zeta'), { people: [ANN] }]], [['One+Two', 'Three'], [], []]);
      // Nobody named: the party decides, also against an article that does name someone.
      await check([
        ['one', 'Democrats who could run for president in 2028', NOBODY('D')], ['two', 'Republicans who could run for president in 2028', NOBODY('R')],
        ['three', 'People who could run for president in 2028', NOBODY()], ['four', 'John Sample could run for president in 2028', { people: [JOHN] }],
      ], [['One+Three'], ['Two+Four'], []]);
      // One event stays one story when some outlets name one more person, or only one of the two.
      const debate = 'Rivals meet for first 2028 presidential debate';
      await check([
        ['one', debate, { people: [JANE, ANN] }], ['two', debate, { people: [JANE] }], ['three', debate, { people: [ANN] }], ['four', debate, { people: [ANN, BO] }], ['five', debate, NOBODY('D')],
      ], [['One+Two+Three+Four+Five'], [], []]);
    }
  });

  test('a headline that may name someone else is another story, though the label is not sure who', async () => {
    const TED: NewsPerson = { key: 'ted-sample-jr', name: 'Ted Sample Jr.', party: 'R' };
    await run('SUCCEEDED', 1, metadata({ people: [JANE, JOHN, TED, ANN] }));
    /** Each story's outlets, oldest first. */
    const grouped = async (...rows: Array<[outlet: string, headline: string, label?: Label]>) => {
      for (const [index, [outlet, headline, label = {}]] of rows.entries()) await article(outlet, headline, 40 - index * 5, label);
      const { data } = await answer();
      await db.electionNewsArticle.deleteMany({ where: { ingestionRunId: runId } });
      return [data.democratic, data.republican, data.overall].flatMap((section) => section.stories).sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt))
        .map((story) => [story.outlet, ...story.alsoCoveredBy.map((also) => also.outlet)].join('+'));
    };
    const example = 'Example Zigzags Toward 2028 Presidential Campaign';
    const sample = 'Sample Zigzags Toward 2028 Presidential Campaign';
    // A last name alone is not enough for the label when someone else's search found the article.
    for (const headline of [example, sample]) assert.deepEqual(labelArticle({ headline, snippet: null, queries: ['2028 presidential election'] }, [JANE, JOHN]).people, []);
    for (const [one, two, person] of [[example, sample, JANE], [sample, example, JOHN]] as const) {
      assert.deepEqual(await grouped(['one', one, { people: [person] }], ['two', two]), ['One', 'Two']);
      assert.deepEqual(await grouped(['one', one], ['two', two, { people: [person === JANE ? JOHN : JANE] }]), ['One', 'Two']);
      assert.deepEqual(await grouped(['one', one], ['two', two], ['three', one], ['four', two.replace(' ', "'s Team ")]), ['One+Three', 'Two+Four']);
      // Naming the same third person, whom the label is not sure of either, doesn't make it one story.
      assert.deepEqual(await grouped(['one', `${one} Against Zeta`], ['two', `${two} Against Zeta`]), ['One', 'Two']);
    }
    // Unsure on one side only, about the same person.
    assert.deepEqual(await grouped(['one', example, { people: [JANE] }], ['two', example]), ['One+Two']);
    // A last name two people share is whoever the label says it is.
    assert.deepEqual(await grouped(['one', `Ted ${sample}`, { people: [TED] }], ['two', `John ${sample}`, { people: [JOHN] }]), ['One', 'Two']);
    // A word without a capital is no name.
    assert.deepEqual(await grouped(['one', 'Jane Example gives a sample of her 2028 campaign plans', { people: [JANE] }], ['two', 'Democrat gives a sample of her 2028 campaign plans']), ['One+Two']);
  });

  test('an outlet\'s next article is lost in its first one only when they say the same', async () => {
    const pairs: Array<[string, string, number]> = [
      ['Example leads 2028 Democratic primary poll in Iowa', 'Example leads 2028 Democratic primary poll in Nevada', 2],
      ['Gov. Testman launches 2028 presidential campaign', 'Gov. Fillmore launches 2028 presidential campaign', 2],
      ['Example leads Zeta in 2028 poll', 'Zeta leads Example in 2028 poll', 2],
      ['Example leads 2028 Democratic primary poll in Iowa', 'Example Leads the 2028 Democratic Primary Poll in Iowa', 1],
    ];
    for (const [first, second, total] of pairs) {
      await article('one', first, 20, { people: [JANE, ANN] });
      await article('one', second, 10, { people: [JANE, ANN] });
      await article('two', first, 5, { people: [JANE, ANN] });
      const { democratic } = (await answer()).data;
      assert.deepEqual([democratic.total, democratic.stories.at(-1)!.outletCount], [total, 2], second);
      await db.electionNewsArticle.deleteMany({ where: { ingestionRunId: runId } });
    }
  });

  test('filters choose stories without changing them, and the list of people stays whole', async () => {
    await run('SUCCEEDED', 1, metadata({ people: [JOHN] }));
    await article('one', 'Example leads new national survey', 3, { people: [JANE], topic: 'POLLS' });
    await article('two', 'Example leads new national survey', 2, { people: [JANE, ANN] });
    await article('three', 'Sample visits a flood zone', 4, { people: [JOHN], relation: 'MAYBE' });
    await article('four', 'Sample wins a straw vote', 20 * 24, { people: [JOHN], topic: 'POLLS' });
    const all = (await answer()).data;
    assert.deepEqual(all.people, [JANE, JOHN, ANN]);

    const ann = (await answer({ person: ANN.key })).data;
    assert.deepEqual([ann.democratic, ann.republican.total, ann.people], [all.democratic, 0, all.people]);
    assert.deepEqual(headlines((await answer({ topic: 'polls', days: '30' })).data), [['Example leads new national survey'], ['Sample wins a straw vote'], []]);
    assert.deepEqual(headlines((await answer({ about: '2028' })).data), [['Example leads new national survey'], [], []]);
    assert.deepEqual(headlines((await answer({ days: '1', person: 'nobody-here' })).data), [[], [], []]);
  });

  test('when news was last checked: never, current, late, and after a failure', async () => {
    const collection = async () => (await answer()).data.collection;
    assert.deepEqual(await collection(), { state: 'never', lastCheckedAt: null, nameSearches: null, perSearch: null, labelledBy: null, leftOut: 0 });
    await run('FAILED', 60, {}, 'secret-token at host');
    assert.equal((await collection()).state, 'never');

    const old = await run('SUCCEEDED', 37);
    assert.equal((await collection()).state, 'late');
    await db.ingestionRun.update({ where: { id: old.id }, data: { completedAt: hoursAgo(35), startedAt: hoursAgo(35.1), metadata: metadata({ people: [JANE, ANN, JOHN], labelledBy: 'AI' }) } });
    assert.deepEqual(await collection(), { state: 'current', lastCheckedAt: hoursAgo(35).toISOString(), nameSearches: { D: 2, R: 1, O: 0 }, perSearch: 12, labelledBy: 'ai', leftOut: 0 });
    assert.deepEqual((await answer()).meta.limitations, [], 'the older failure no longer matters');

    await run('FAILED', 10, {}, 'secret-token at host');
    const failed = await answer();
    assert.deepEqual([failed.data.collection.state, failed.data.collection.lastCheckedAt], ['late', hoursAgo(35).toISOString()]);
    assert.deepEqual(failed.meta.limitations, ['The last search failed.']);
    assert.ok(!JSON.stringify(failed).includes('secret-token'));
    await run('CANCELLED', 5, {}, 'Budget');
    assert.deepEqual((await answer()).meta.limitations, ['The last search was skipped.']);
  });

  test('a cut search, one out of time, borrowed names and a run with odd details are said or survived', async () => {
    await run('SUCCEEDED', 5, metadata({ perSearch: 4, incomplete: true, peopleFromLastRun: true }));
    const { limitations } = (await answer()).meta;
    assert.equal(limitations.length, 3);
    assert.match(limitations[0], /cut short to stay within its budget/);
    assert.match(limitations[1], /ran out of time/);
    assert.match(limitations[2], /Polls could not be read/);

    await run('SUCCEEDED', 1, { actorId: 7 });
    const logged = console.error;
    const errors: unknown[] = [];
    console.error = (...parts) => { errors.push(parts); };
    try {
      const { data } = await answer();
      assert.deepEqual(data.collection, { state: 'current', lastCheckedAt: hoursAgo(1).toISOString(), nameSearches: null, perSearch: null, labelledBy: null, leftOut: 0 });
      assert.equal(errors.length, 1);
    } finally {
      console.error = logged;
    }
  });

  test('a long list is cut, counted in full, and said to be cut', async () => {
    const extra = 5;
    const rows = Array.from({ length: MAX_STORIES + extra }, (_, index) => ({ ...found('one', `Story${index} words${index} apart${index}`, index / 10, { now: NOW }), id: `${SOURCE}:${index}` }));
    await db.electionNewsArticle.createMany({ data: rows.map((row) => ({ ...row, cycle: 2028, ingestionRunId: runId, rawArtifactId })) });
    await db.electionNewsLabel.createMany({ data: rows.map(({ id }) => ({ ...labelRow({ people: [JOHN] }), articleId: id })) });
    const { data, meta } = await answer();
    assert.deepEqual([data.republican.total, data.republican.stories.length, data.republican.stories[0].id], [MAX_STORIES + extra, MAX_STORIES, `${SOURCE}:0`]);
    assert.deepEqual(meta.limitations, ['Only the newest 200 of 205 Republican stories are listed.']);
  });

  test('the kept window is read once a minute, and a failed read is tried again', async () => {
    let reads = 0;
    let broken = true;
    const counting = db.$extends({ query: { $queryRaw: ({ args, query }) => { reads += 1; if (broken) throw new Error('down'); return query(args); } } }) as unknown as PrismaClient;
    const ask = (seconds: number, person: string) => news2028Answer(counting, newsQuery.parse({ person }), new Date(NOW.getTime() + seconds * 1000), SOURCE, keptWindow);
    await assert.rejects(ask(0, 'made-up-one'), /down/);
    broken = false;
    await Promise.all([ask(1, 'made-up-one'), ask(2, 'made-up-two'), ask(59, 'made-up-three')]);
    assert.equal(reads, 2);
    await ask(62, 'made-up-one');
    assert.equal(reads, 3);
  });
});

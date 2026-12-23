import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { ApifyNewsClient, buildActorInput, parseInputOverrides } from './apify-client.js';
import { MIN_ITEMS_PER_RUN, planRun, remainingUsd } from './budget.js';
import { isExcludedDomain } from './domain-rules.js';
import { canonicalizeUrl, cleanHeadline, describeItemShape, describeRejected, normalizeItems, parsePublishedAt } from './normalize.js';
import { outletLabel } from './outlets.js';
import { buildNewsQueries, plainQuery } from './queries.js';
import { groupStories, guessTopic, looksPolitical, rankStories } from './stories.js';
import { article } from './test-fixtures.js';
import { cpuMs } from '../../utils/test-speed.js';

const NOW = new Date('2026-10-28T16:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

test('every query is limited to the past day, and results are added on election night', () => {
  const before = buildNewsQueries(NOW);
  assert(before.length >= 6);
  assert(before.every((query) => query.endsWith(' when:1d')));
  assert(!before.some((query) => query.includes('election results')));
  assert(buildNewsQueries(new Date('2026-11-04T01:00:00Z')).includes('election results when:1d'));
  assert.equal(plainQuery('Senate race when:1d'), 'Senate race');
});

test('actor input defaults can be renamed or removed by the overrides', () => {
  const request = { queries: ['a when:1d', 'b when:1d'], maxItemsPerQuery: 25, maxItems: 50, maxChargeUsd: 0.12 };
  const input = buildActorInput(request);
  assert.deepEqual(input.queries, request.queries);
  assert.equal(input.timeframe, '1d');
  assert.equal(input.maxItems, 50);

  const renamed = buildActorInput(request, parseInputOverrides('{"queries": null, "searchTerms": "$QUERIES", "timeframe": "24h"}'));
  assert.equal('queries' in renamed, false);
  assert.deepEqual(renamed.searchTerms, request.queries);
  assert.equal(renamed.timeframe, '24h');

  // An actor with its own time filter gets the queries without `when:1d`.
  const plain = buildActorInput(request, parseInputOverrides('{"queries": "$PLAIN_QUERIES", "timeframe": null, "timeRange": "day"}'));
  assert.deepEqual(plain.queries, ['a', 'b']);
  assert.equal(plain.timeRange, 'day');
  assert.equal('timeframe' in plain, false);
  assert.deepEqual(parseInputOverrides(undefined), {});
  assert.throws(() => parseInputOverrides('[1]'), /JSON object/);
});

test('a broken input setting is named and never quoted', async () => {
  assert.throws(() => parseInputOverrides('pasted'), { message: 'APIFY_NEWS_INPUT_JSON is not valid JSON' });
  const { env } = await import('../../config/env.js');
  const { newsConfigProblem } = await import('./run-news-sync.js');
  const before = { APIFY_TOKEN: env.APIFY_TOKEN, APIFY_NEWS_ACTOR_ID: env.APIFY_NEWS_ACTOR_ID, APIFY_NEWS_INPUT_JSON: env.APIFY_NEWS_INPUT_JSON };
  Object.assign(env, { APIFY_TOKEN: 'made-up', APIFY_NEWS_ACTOR_ID: 'test/actor', APIFY_NEWS_INPUT_JSON: 'pasted' });
  try {
    assert.equal(newsConfigProblem(), 'APIFY_NEWS_INPUT_JSON is not a valid JSON object');
    env.APIFY_NEWS_INPUT_JSON = '{"language":"en"}';
    assert.equal(newsConfigProblem(), null);
  } finally {
    Object.assign(env, before);
  }
});

test('a paid run is asked for once, even when the reply is lost; reading its answer is tried again', async () => {
  const calls: string[] = [];
  const server = createServer((request, response) => {
    const path = request.url!.split('?')[0];
    calls.push(`${request.method} ${path}`);
    request.resume();
    const send = (body: unknown) => response.setHeader('content-type', 'application/json').end(JSON.stringify(body));
    // The first start, and the first look at the run that the second one started.
    if (calls.length === 1 || calls.length === 3) request.socket.destroy();
    else send(path.includes('/datasets/') ? [{ title: 'A story' }] : { data: { id: 'run1', status: 'SUCCEEDED', defaultDatasetId: 'set1', usageTotalUsd: 0.2 } });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  try {
    const client = new ApifyNewsClient({ token: 'made-up', actorId: 'test/actor', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
    const request = { queries: ['a'], maxItemsPerQuery: 1, maxItems: 1, maxChargeUsd: 0.1 };
    await assert.rejects(client.search(request));
    assert.deepEqual(calls, ['POST /v2/actors/test~actor/runs']);

    const { items, costUsd } = await client.search(request);
    assert.deepEqual([items, costUsd], [[{ title: 'A story' }], 0.2]);
    assert.deepEqual(calls.slice(1), ['POST /v2/actors/test~actor/runs', 'GET /v2/actor-runs/run1', 'GET /v2/actor-runs/run1', 'GET /v2/datasets/set1/items']);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('the chosen build of the actor is asked for, and the one that ran is reported', async () => {
  const starts: Array<string | null> = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    if (request.method === 'POST') starts.push(url.searchParams.get('build'));
    request.resume();
    response.setHeader('content-type', 'application/json').end(JSON.stringify(url.pathname.includes('/datasets/')
      ? [] : { data: { id: 'run1', status: 'SUCCEEDED', defaultDatasetId: 'set1', buildNumber: '1.2.345' } }));
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  try {
    const options = { token: 'made-up', actorId: 'test/actor', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
    const request = { queries: ['a'], maxItemsPerQuery: 1, maxItems: 1, maxChargeUsd: 0.1 };
    assert.equal((await new ApifyNewsClient({ ...options, build: '1.2.345' }).search(request)).build, '1.2.345');
    await new ApifyNewsClient({ ...options, build: '' }).search(request);
    assert.deepEqual(starts, ['1.2.345', null]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('URLs are canonicalized: host, tracking parameters, fragments, and AMP', () => {
  assert.equal(
    canonicalizeUrl('http://WWW.Example.com/politics/story/amp/?utm_source=x&b=2&fbclid=y&a=1#top'),
    'https://example.com/politics/story?a=1&b=2',
  );
  assert.equal(canonicalizeUrl('https://example.com/a/story.amp.html'), 'https://example.com/a/story.html');
  assert.equal(canonicalizeUrl('ftp://example.com/x'), null);
  assert.equal(canonicalizeUrl('not a url'), null);
});

test('publish times: ISO, RSS, epoch seconds, and relative', () => {
  assert.equal(parsePublishedAt('2026-10-28T12:00:00Z', NOW)?.toISOString(), '2026-10-28T12:00:00.000Z');
  assert.equal(parsePublishedAt('Wed, 28 Oct 2026 12:00:00 GMT', NOW)?.toISOString(), '2026-10-28T12:00:00.000Z');
  assert.equal(parsePublishedAt(1_793_188_800, NOW)?.toISOString(), new Date(1_793_188_800_000).toISOString());
  assert.equal(parsePublishedAt('3 hours ago', NOW)?.toISOString(), hoursAgo(3));
  assert.equal(parsePublishedAt('soon', NOW), null);
  assert.equal(cleanHeadline('Senate passes bill - The Daily', 'The Daily'), 'Senate passes bill');
});

test('excluded domains cover subdomains and official press releases, nothing else', () => {
  assert(isExcludedDomain('m.facebook.com'));
  assert(isExcludedDomain('www.prnewswire.com'));
  assert(isExcludedDomain('smith.house.gov'));
  assert(isExcludedDomain('janedoeforcongress.com'));
  assert(!isExcludedDomain('apnews.com'));
  assert(!isExcludedDomain('notx.com'));
});

test('normalize keeps the past 24 hours, rejects by reason, and merges duplicates', () => {
  const items = [
    { title: 'Senate leaders strike spending deal - Wire One', link: 'https://news.google.com/rss/articles/abc', decodedUrl: 'https://wireone.com/deal?utm_medium=rss', source: { name: 'Wire One' }, publishedAt: hoursAgo(2), description: 'Leaders agreed late Tuesday.', query: 'Congress when:1d' },
    // Same link found by another search: one article, two queries.
    { title: 'Senate leaders strike spending deal', url: 'https://www.wireone.com/deal', source: 'Wire One', publishedAt: hoursAgo(2), query: 'Senate race when:1d' },
    // Same outlet and headline at another link.
    { title: 'Senate leaders strike spending deal', url: 'https://wireone.com/deal-2', source: 'Wire One', publishedAt: hoursAgo(1) },
    { title: 'Undecoded', link: 'https://news.google.com/rss/articles/xyz', publishedAt: hoursAgo(1) },
    { title: 'Old', url: 'https://paper.com/old', publishedAt: hoursAgo(30) },
    { title: 'Future', url: 'https://paper.com/future', publishedAt: hoursAgo(-3) },
    { title: 'Press release', url: 'https://www.businesswire.com/x', publishedAt: hoursAgo(1) },
    { url: 'https://paper.com/no-title', publishedAt: hoursAgo(1) },
    { title: 'No time', url: 'https://paper.com/no-time' },
    { title: 'No link' },
    'junk',
  ];
  const { articles, rejected } = normalizeItems(items, { now: NOW });
  assert.equal(articles.length, 1);
  const [article] = articles;
  assert.equal(article.url, 'https://wireone.com/deal');
  assert.equal(article.headline, 'Senate leaders strike spending deal');
  assert.equal(article.outlet, 'Wire One');
  assert.equal(article.outletDomain, 'wireone.com');
  assert.equal(article.snippet, 'Leaders agreed late Tuesday.');
  assert.deepEqual(article.queries, ['Congress when:1d', 'Senate race when:1d']);
  assert.deepEqual(rejected, {
    duplicate: 2, google_redirect: 1, too_old: 1, in_future: 1, excluded_domain: 1, no_headline: 1, no_publish_time: 1, no_url: 1, not_an_object: 1,
  });
});

test('text the database would refuse is cleaned: NULs, and emoji cut in half by us or by the feed', () => {
  const item = { title: 'Poll\u0000 of the \ud83d race 🗳️', url: 'https://paper.com/a', publishedAt: hoursAgo(1), description: `${'x'.repeat(299)}🗳 and more`, source: 'Pa\u0000per', query: 'a\u0000 \udc00b' };
  const [{ headline, snippet, outlet, queries }] = normalizeItems([item], { now: NOW }).articles;
  assert.deepEqual([headline, snippet, outlet, queries], ['Poll of the race 🗳️', `${'x'.repeat(299)}🗳`, 'Paper', ['a b']]);
});

test('an outlet name stands alone only when the address backs it up', () => {
  // A well-known outlet's own site, whatever the feed calls it.
  assert.equal(outletLabel('Associated Press', 'apnews.com'), 'AP News');
  assert.equal(outletLabel(null, 'edition.cnn.com'), 'CNN');
  // Its name on any other site is dropped.
  for (const [claim, domain] of [['Associated Press', 'news.example'], ['AP News', 'apnews.example'], ['ap  news', 'apnews.com.news.example'], ['NEW YORK TIMES', 'nytimes.example']]) {
    assert.equal(outletLabel(claim, domain), domain);
  }
  // Everyone else: the domain is added unless it plainly is the name.
  assert.equal(outletLabel('The Boston Globe', 'bostonglobe.com'), 'The Boston Globe');
  assert.equal(outletLabel('Wire One', 'news.wireone.co.uk'), 'Wire One');
  assert.equal(outletLabel('The Philadelphia Inquirer', 'inquirer.com'), 'The Philadelphia Inquirer (inquirer.com)');
  assert.equal(outletLabel('Аssociated Press', 'news.example'), 'Аssociated Press (news.example)', 'a look-alike first letter');
  assert.equal(outletLabel('Local Paper', 'localpaper.other.example'), 'Local Paper (localpaper.other.example)', 'a subdomain is not the site');
  assert.equal(outletLabel('  ', 'paper.com'), 'paper.com');
});

test('links with a login in them, links too long to be real and times no calendar holds are refused; long text is cut', () => {
  assert.equal(canonicalizeUrl('https://apnews.com@other.example/story'), null);
  assert.equal(canonicalizeUrl('https://a:b@other.example/story'), null);
  const good = { title: 'A story', url: 'https://paper.com/a', publishedAt: hoursAgo(1) };
  const { articles, rejected } = normalizeItems([
    { ...good, url: 'https://apnews.com@other.example/story' }, { ...good, url: `https://paper.com/${'a'.repeat(2000)}` },
    { ...good, publishedAt: 1e20 }, { ...good, publishedAt: `${'9'.repeat(400)} hours ago` },
    { ...good, title: '🗳️ '.repeat(400), source: 'N'.repeat(500), query: 'q'.repeat(5000) },
  ], { now: NOW });
  assert.deepEqual(rejected, { no_url: 2, no_publish_time: 2 });
  const [{ headline, outlet, queries }] = articles;
  assert.deepEqual([[...headline].length <= 300, !/\p{Surrogate}/u.test(headline), outlet, queries[0].length], [true, true, `${'N'.repeat(100)} (paper.com)`, 500]);
});

/** Processor time for cleaning 50 results whose every text and link is `part` over and over. */
function cleaningMs(part: string): number {
  const long = part.repeat(100_000);
  const items = Array.from({ length: 50 }, () => ({ title: long, description: long, source: long, publishedAt: long, query: long, url: `https://paper.com/${part.repeat(Math.floor(1900 / part.length))}`, link: `https://google.${long}1/` }));
  return cpuMs(() => { normalizeItems(items, { now: NOW }); describeItemShape(items[0]); });
}

// These limits leave room for a slow machine: a batch takes up to 0.2 s of processor time on a laptop, and 0.9 s on its slow cores.
test('no text or link from the feed makes cleaning slow', () => {
  for (const part of ['<', '<a', '>', '&amp;', ' ', '/', '/a', '/amp', '.amp', '9', '\ud83d', '🗳']) {
    const ms = cleaningMs(part);
    assert(ms < 3000, `${JSON.stringify(part)} took ${Math.round(ms)} ms`);
  }
  const ms = cpuMs(() => canonicalizeUrl(`https://paper.com/${'/'.repeat(100_000)}a`));
  assert(ms < 500, `a long run of slashes took ${Math.round(ms)} ms`);
});

// Text is cut to 5000 characters first, so a slow tag pattern costs about a second here and a fixed limit could miss it. A run of
// "<" should cost about the same as a run of ">" on any machine; a pattern that rescans the text from every "<" costs 28 times as much.
test('tags that never close cost no more to clean than plain text', () => {
  const rounds = Array.from({ length: 3 }, () => ({ open: cleaningMs('<'), close: cleaningMs('>') }));
  const open = Math.min(...rounds.map((round) => round.open));
  const close = Math.min(...rounds.map((round) => round.close));
  assert(open < close * 10, `"<" took ${Math.round(open)} ms and ">" ${Math.round(close)} ms`);
});

test('HTML codes are read once: a code that was itself written as text stays text', () => {
  const [{ headline }] = normalizeItems([{ title: 'Q&amp;A: what &amp;quot;electable&amp;quot; means &#39;28', url: 'https://paper.com/b', publishedAt: hoursAgo(1) }], { now: NOW }).articles;
  assert.equal(headline, "Q&A: what &quot;electable&quot; means '28");
});

test('an outlet homepage is never used as the article link', () => {
  // Google News feed rows: an undecoded link, and the outlet's homepage in sourceUrl.
  const items = [
    { title: 'Senate control hinges on three races - The Times', link: 'https://news.google.com/rss/articles/CBMiAAA', source: 'The Times', sourceUrl: 'https://www.thetimes.com', publishedAt: hoursAgo(2) },
    { title: 'Early voting sets a record - The Times', link: 'https://news.google.com/rss/articles/CBMiBBB', source: 'The Times', sourceUrl: 'https://www.thetimes.com/?utm_source=rss', publishedAt: hoursAgo(3) },
    // Decoded: the article link wins over the homepage.
    { title: 'Court hears ballot case - The Times', link: 'https://www.thetimes.com/politics/ballot-case', source: 'The Times', sourceUrl: 'https://www.thetimes.com', publishedAt: hoursAgo(1) },
    { title: 'Homepage only', publisherUrl: 'https://paper.com/', publishedAt: hoursAgo(1) },
    { title: 'Query-string article', url: 'https://paper.com/?p=123', publishedAt: hoursAgo(1) },
  ];
  const { articles, rejected } = normalizeItems(items, { now: NOW });
  assert.deepEqual(articles.map((article) => article.url), ['https://thetimes.com/politics/ballot-case', 'https://paper.com/?p=123']);
  assert.deepEqual(rejected, { google_redirect: 2, no_url: 1 });
});

test('a run with nothing usable logs why: rejection counts and the shape of a result', () => {
  assert.equal(describeRejected({ no_url: 1, google_redirect: 8, too_old: 2 }), 'google_redirect 8, too_old 2, no_url 1');
  assert.equal(describeRejected({}), '');
  assert.equal(
    describeItemShape({ title: 'A - The Times', link: 'https://news.google.com/rss/articles/CBMiAAA', source: 'The Times', sourceUrl: 'https://www.thetimes.com', pubDate: 'Wed, 28 Oct 2026 12:00:00 GMT' }),
    'fields title, link, source, sourceUrl, pubDate; links link=news.google.com (Google link), sourceUrl=thetimes.com (homepage); time pubDate="Wed, 28 Oct 2026 12:00:00 GMT"',
  );
  assert.equal(describeItemShape({ headline: 'B', articleLink: 'https://x.com/b' }), 'fields headline, articleLink; links (none); time (none)');
  assert.equal(describeItemShape('text'), 'not an object (string)');
});

test('stories group the same event across outlets and rank by coverage and age', () => {
  const article = (outlet: string, headline: string, hours: number, query = 'q') => ({
    id: `${outlet}-${hours}`, url: `https://${outlet}.com/${hours}`, headline, snippet: null, outlet, outletDomain: `${outlet}.com`,
    publishedAt: new Date(hoursAgo(hours)), queries: [query],
  });
  const stories = groupStories([
    article('one', 'Supreme Court agrees to hear mail ballot deadline case', 5),
    article('two', 'Supreme Court will hear mail ballot deadline case', 4, 'q2'),
    article('three', 'Supreme Court to hear case on mail ballot deadline', 3),
    article('four', 'Governor signs state budget after long standoff', 1),
    article('five', 'Local team wins the championship race', 0.5),
  ]);
  assert.equal(stories.length, 3);
  const court = stories.find((story) => story.outletCount === 3)!;
  assert.equal(court.lead.outlet, 'one', 'the earliest report leads');
  assert.equal(court.queryHits, 2);
  assert.equal(court.latestAt.toISOString(), hoursAgo(3));

  const ranked = rankStories(stories, NOW);
  assert.equal(ranked[0], court, 'three outlets beat one newer outlet');
  assert.deepEqual(stories.filter(looksPolitical).map((story) => story.lead.outlet), ['one', 'four']);
  assert.equal(guessTopic(court.lead.headline), 'COURTS');
  assert.equal(guessTopic('New poll shows tight Senate race'), 'POLLS');
  assert.equal(guessTopic('Candidates clash in final Senate debate'), 'CAMPAIGN', 'campaign words win over the chamber name');
  assert.equal(guessTopic('Something else entirely'), 'OTHER');
});

test('a story is asked once about each article, however many of its articles match', () => {
  const same = Array.from({ length: 30 }, (_, index) => article(`outlet${index}`, 'Senate passes stopgap funding bill', 30 - index));
  let asked = 0;
  const stories = groupStories([...same, article('late', 'Senate passes stopgap funding bill', 0)], { canJoin: (_story, { outlet }) => { asked += 1; return outlet !== 'Late'; } });
  assert.deepEqual([stories.map((story) => story.articles.length), asked], [[30, 1], 30]);
});

test('a court rules, but ruling out a run and a party\'s or a debate\'s rules are not about courts', () => {
  for (const headline of ['9th Circuit rules against new map', 'Ruling on ballot access expected', 'Panel rules candidate can stay on ballot', 'Judge rules out delay in map case']) {
    assert.equal(guessTopic(headline), 'COURTS', headline);
  }
  for (const headline of ['Jane Example rules out 2028 run', 'Jane Example rules herself out of 2028', 'John Sample not ruling out 2028 run', 'DNC rules panel meets', 'RNC rules panel meets']) {
    assert.equal(guessTopic(headline), 'OTHER', headline);
  }
  assert.equal(guessTopic('Rivals agree on debate rules'), 'CAMPAIGN');
});

test('budget: shrink to what is left, skip below the minimum, and name the cap', () => {
  const limits = { dailyUsd: 10, totalUsd: 180 };
  const full = planRun({ wantedItems: 200, pricePer1000Usd: 2, limits, spend: { last24hUsd: 0, totalUsd: 0 } });
  assert.deepEqual(full, { ok: true, maxItems: 200, maxChargeUsd: 0.48, estimateUsd: 0.48 });

  const shrunk = planRun({ wantedItems: 200, pricePer1000Usd: 2, limits, spend: { last24hUsd: 9.8, totalUsd: 50 } });
  assert.equal(shrunk.ok, true);
  assert.equal(shrunk.maxItems, 83);
  assert(shrunk.maxChargeUsd <= 0.2);

  const daily = planRun({ wantedItems: 200, pricePer1000Usd: 2, limits, spend: { last24hUsd: 9.95, totalUsd: 50 } });
  assert.equal(daily.ok, false);
  assert.match(daily.reason!, /daily news budget/);
  assert(daily.reason!.includes(`minimum ${MIN_ITEMS_PER_RUN}`));

  const total = planRun({ wantedItems: 200, pricePer1000Usd: 2, limits, spend: { last24hUsd: 1, totalUsd: 180 } });
  assert.match(total.reason!, /total news budget/);
  assert.equal(remainingUsd(limits, { last24hUsd: 12, totalUsd: 0 }), 0);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildCatalog, followedEventMarkets, parseFollowedEvent, type JsonFetcher } from './catalog.js';
import type { KalshiEvent } from './shared.js';

// Recorded from Kalshi's public API on 2026-12-21, trimmed (see the file's `_recorded`).
const recorded = JSON.parse(readFileSync(new URL('./fixtures/followed-events-2026-12-21.json', import.meta.url), 'utf8')) as {
  events: Record<string, { event: KalshiEvent & { markets_total: number } }>;
};
const event = (ticker: string) => recorded.events[ticker].event;
const FOLLOWED = Object.keys(recorded.events);

test('followed events get race keys that carry their year, and a scope', () => {
  const places = Object.fromEntries(FOLLOWED.map((ticker) => {
    const place = parseFollowedEvent(ticker);
    return [ticker, [place.scope, place.race, place.stateCode, place.party]];
  }));
  assert.deepEqual(places, {
    'KXPRESPERSON-28': ['NATIONAL_PRESIDENT', 'US-PRES-PERSON-2028', null, null],
    'KXPRESPARTY-2028': ['NATIONAL_PRESIDENT', 'US-PRES-2028', null, 'ticker'],
    'KXPOPVOTE-28': ['NATIONAL_POPULAR_VOTE', 'US-POPVOTE-2028', null, 'ticker'],
    'KXPRESSTATE-TX-28': ['STATE_PRESIDENT', 'TX-PRES-2028', 'TX', 'ticker'],
    'KXPRESNOMD-28': ['PRESIDENTIAL_NOMINEE', 'US-PRES-NOM-D-2028', null, 'D'],
    'KXPRESNOMR-28': ['PRESIDENTIAL_NOMINEE', 'US-PRES-NOM-R-2028', null, 'R'],
    'CONTROLS-2028': ['NATIONAL_SENATE', 'US-SENATE-2028', null, 'ticker'],
    'CONTROLH-2028': ['NATIONAL_HOUSE', 'US-HOUSE-2028', null, 'ticker'],
  });
  // Never the 2026 keys, which the board, history and the monitor already use.
  assert.ok(Object.values(places).every(([, race]) => !['US-HOUSE', 'US-SENATE'].includes(race as string)));
});

test('an event of an unknown shape keeps its own ticker, so a new setting still follows it', () => {
  assert.deepEqual(parseFollowedEvent('kxgovpa-30'), { scope: 'OTHER', race: 'KXGOVPA-30', stateCode: null, district: null, party: null });
  assert.equal(parseFollowedEvent('KXPRESSTATE-ZZ-28').scope, 'OTHER', 'not a state');
  assert.equal(parseFollowedEvent('KXPRESSTATE-PA-2032').race, 'PA-PRES-2032');
});

test('followed markets from the recorded events: open only, named, party only where it is known', () => {
  const byEvent = Object.fromEntries(FOLLOWED.map((ticker) => [ticker, followedEventMarkets(event(ticker))]));
  for (const markets of Object.values(byEvent)) assert.ok(markets.every((market) => market.followed && market.url.startsWith('https://kalshi.com/')));

  // A candidate for president has no party in the ticker, and none is guessed.
  assert.deepEqual(byEvent['KXPRESPERSON-28'].slice(0, 2).map((market) => [market.race, market.outcome, market.party]),
    [['US-PRES-PERSON-2028', 'Gavin Newsom', null], ['US-PRES-PERSON-2028', 'Alexandria Ocasio-Cortez', null]]);
  // Everyone in a party's nominee market is that party's.
  assert.ok(byEvent['KXPRESNOMD-28'].every((market) => market.party === 'D'));
  assert.ok(byEvent['KXPRESNOMR-28'].every((market) => market.party === 'R'));
  // The recorded Democratic event has one inactive contract; it is skipped until it opens.
  assert.equal(event('KXPRESNOMD-28').markets?.length, 6);
  assert.equal(byEvent['KXPRESNOMD-28'].length, 5);

  for (const ticker of ['KXPRESPARTY-2028', 'KXPOPVOTE-28', 'KXPRESSTATE-TX-28', 'CONTROLS-2028', 'CONTROLH-2028']) {
    assert.deepEqual(byEvent[ticker].map((market) => [market.outcome, market.party]), [['Democratic Party', 'D'], ['Republican Party', 'R']], ticker);
  }
  const [texas] = byEvent['KXPRESSTATE-TX-28'];
  assert.deepEqual([texas.scope, texas.race, texas.stateCode, texas.district], ['STATE_PRESIDENT', 'TX-PRES-2028', 'TX', null]);
  assert.deepEqual(texas.seed, { bid: '0.4200', ask: '0.4300', last: '0.4300' });
});

const SETTLED_CONTROL = {
  event_ticker: 'CONTROLH-2026', title: 'Which party will win the U.S. House?',
  markets: [{ ticker: 'CONTROLH-2026-D', yes_sub_title: 'Democratic Party', status: 'finalized' }],
};

test('the catalog reads every followed event alongside the settled 2026 races', async () => {
  const requested: string[] = [];
  const fetcher: JsonFetcher = async <T>(url: string) => {
    requested.push(url);
    const path = decodeURIComponent(new URL(url).pathname);
    if (path.endsWith('/events/CONTROLH-2026')) return { event: SETTLED_CONTROL } as T;
    const ticker = path.split('/events/')[1];
    if (ticker && recorded.events[ticker]) return { event: event(ticker) } as T;
    if (path.endsWith('/events')) return { events: [] } as T;
    return null;
  };
  const notes: string[] = [];
  // CONTROLH-2026 in the setting is skipped (the 2026 entry wins); a ticker Kalshi doesn't know is noted.
  const { markets, failed } = await buildCatalog('https://kalshi.test/trade-api/v2', fetcher, (note) => notes.push(note),
    [...FOLLOWED, 'CONTROLH-2026', 'KXNOTREAL-28']);
  assert.equal(failed, 0);
  assert.equal(requested.filter((url) => url.includes('/events/CONTROLH-2026?')).length, 1);
  assert.deepEqual([...new Set(markets.map((market) => market.race))], [
    'US-PRES-PERSON-2028', 'US-PRES-2028', 'US-POPVOTE-2028', 'TX-PRES-2028', 'US-PRES-NOM-D-2028', 'US-PRES-NOM-R-2028',
    'US-SENATE-2028', 'US-HOUSE-2028',
  ]);
  assert.ok(markets.every((market) => market.followed));
  assert.equal(new Set(markets.map((market) => market.ticker)).size, markets.length);
  assert.ok(notes.includes('followed event KXNOTREAL-28 was not found'));
});

test('a followed event that fails is counted, so the previous catalog keeps its markets', async () => {
  const fetcher: JsonFetcher = async <T>(url: string) => {
    if (url.includes('/events/CONTROLS-2028')) throw new Error('Kalshi REST returned 429');
    if (url.includes('/events/CONTROLH-2028')) return { event: event('CONTROLH-2028') } as T;
    return new URL(url).pathname.endsWith('/events') ? { events: [] } as T : null;
  };
  const notes: string[] = [];
  const result = await buildCatalog('https://kalshi.test/trade-api/v2', fetcher, (note) => notes.push(note), ['CONTROLS-2028', 'CONTROLH-2028']);
  assert.equal(result.failed, 1);
  assert.deepEqual(result.markets.map((market) => market.race), ['US-HOUSE-2028', 'US-HOUSE-2028']);
  assert.ok(!notes.some((note) => note.includes('CONTROLS-2028')), 'a failure is not reported as "not found"');
});

test('hourly snapshots keep only the 2026 markets; followed ones go to market_ticks', async () => {
  const { KalshiLiveFeed } = await import('./live-feed.js');
  const { eventMarkets } = await import('./catalog.js');
  const written: string[] = [];
  const feed = new KalshiLiveFeed(async (inputs) => { written.push(...inputs.map((input) => input.market.ticker)); return inputs.length; });
  const live2026 = { event_ticker: 'CONTROLH-2026', markets: [{ ticker: 'CONTROLH-2026-D', yes_sub_title: 'Democratic Party', status: 'active', last_price_dollars: '0.5000' }] };
  feed.setCatalog([...eventMarkets(live2026, 'NATIONAL_HOUSE', null, null), ...followedEventMarkets(event('CONTROLH-2028'))], 0);
  feed.status = 'live';
  assert.equal(await feed.captureHour(new Date('2026-12-21T15:05:00Z')), 1);
  assert.deepEqual(written, ['CONTROLH-2026-D']);
});

test('what the catalog could not use is one log line with no secret in it', async () => {
  const { catalogNoteLine } = await import('./live-feed.js');
  assert.equal(catalogNoteLine('followed event KXNOTREAL-28 was not found'), '📈 Kalshi: followed event KXNOTREAL-28 was not found; skipped');
  assert.equal(catalogNoteLine('KXODD-28 (Odd\ntoken=made-up-value) has no open market'), '📈 Kalshi: KXODD-28 (Odd token=[redacted] has no open market; skipped');
});

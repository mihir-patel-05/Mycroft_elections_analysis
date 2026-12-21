import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { env } from '../../config/env.js';
import { buildCatalog, followedEventMarkets, parseFollowedEvent, type JsonFetcher } from './catalog.js';
import { parseRaceKey } from './history.js';
import type { KalshiEvent } from './shared.js';

// Recorded from Kalshi's public API on 2026-12-21, trimmed (see the file's `_recorded`).
const recorded = JSON.parse(readFileSync(new URL('./fixtures/followed-2028-places-2026-12-21.json', import.meta.url), 'utf8')) as {
  events: Record<string, { event: KalshiEvent }>;
};
const event = (ticker: string) => recorded.events[ticker].event;

test('2028 places, primaries, matchups and exact results get their own keys, scopes and party rules', () => {
  const places = Object.fromEntries(Object.keys(recorded.events).map((ticker) => {
    const { scope, race, stateCode, district, party } = parseFollowedEvent(ticker);
    return [ticker, [scope, race, stateCode, district, party]];
  }));
  assert.deepEqual(places, {
    'KXPRESSTATE-PA-28': ['STATE_PRESIDENT', 'PA-PRES-2028', 'PA', null, 'ticker'],
    'KXPRESDISTRICT-DC-28': ['STATE_PRESIDENT', 'DC-PRES-2028', 'DC', null, 'ticker'],
    'KXPRESDISTRICT-ME02-28': ['DISTRICT_PRESIDENT', 'ME-02-PRES-2028', 'ME', '02', 'ticker'],
    'KXPRESMATCHUP-28NOV07': ['PRESIDENTIAL_MATCHUP', 'US-PRES-MATCHUP-2028', null, null, null],
    'KXPRESOUTCOME-28NOV07': ['PRESIDENTIAL_OUTCOME', 'US-PRES-OUTCOME-2028', null, null, null],
    'KXDPRESPRIMARY-28NH': ['PRESIDENTIAL_PRIMARY', 'NH-PRES-PRIMARY-D-2028', 'NH', null, 'D'],
    'KXRPRESPRIMARY-28NH': ['PRESIDENTIAL_PRIMARY', 'NH-PRES-PRIMARY-R-2028', 'NH', null, 'R'],
  });
  for (const ticker of ['KXPRESDISTRICT-ME03-28', 'KXPRESDISTRICT-PA07-28', 'KXDPRESPRIMARY-28ZZ', 'KXPRESMATCHUP-28']) {
    assert.deepEqual([parseFollowedEvent(ticker).scope, parseFollowedEvent(ticker).race], ['OTHER', ticker], ticker);
  }
});

test('parties are read only where the contract has one', () => {
  const parties = (ticker: string) => [...new Set(followedEventMarkets(event(ticker)).map((market) => market.party))];
  assert.deepEqual(followedEventMarkets(event('KXPRESDISTRICT-ME02-28')).map((market) => [market.outcome, market.party]),
    [['Democratic Party', 'D'], ['Republican Party', 'R']]);
  assert.deepEqual(parties('KXDPRESPRIMARY-28NH'), ['D']);
  assert.deepEqual(parties('KXRPRESPRIMARY-28NH'), ['R']);
  // "Marco Rubio defeats Gavin Newsom" ends in R with no dash, and names both parties' people.
  assert.deepEqual(parties('KXPRESOUTCOME-28NOV07'), [null]);
  assert.deepEqual(parties('KXPRESMATCHUP-28NOV07'), [null]);
});

test('the default list: every state, the six districts, four primaries a party, all of a known shape and none a 2026 race', () => {
  // A developer's own .env can replace the list.
  if (process.env.KALSHI_TRACKED_EVENTS !== undefined) return;
  const places = env.KALSHI_TRACKED_EVENTS.map((ticker) => parseFollowedEvent(ticker));
  const count = (scope: string) => places.filter((place) => place.scope === scope).length;
  assert.equal(places.length, 73);
  assert.deepEqual([count('STATE_PRESIDENT'), count('DISTRICT_PRESIDENT'), count('PRESIDENTIAL_PRIMARY'), count('OTHER')], [51, 5, 8, 0]);
  assert.equal(new Set(places.map((place) => place.race)).size, places.length, 'one key per event');
  assert.ok(places.every((place) => place.race.endsWith('-2028') && parseRaceKey(place.race) === null), 'the 2026 history API knows none of them');
});

const states = ['PA', 'OH', 'GA', 'NV', 'MI'].map((state) => `KXPRESSTATE-${state}-28`);
const stateEvent = (ticker: string): KalshiEvent => ({
  event_ticker: ticker, title: ticker, markets: [{ ticker: `${ticker}-D`, status: 'active' }, { ticker: `${ticker}-R`, status: 'active' }],
});
const fakeKalshi = (series: () => { events: KalshiEvent[]; cursor?: string }) => {
  const asked: string[] = [];
  const fetcher: JsonFetcher = async <T>(url: string) => {
    const { pathname, searchParams } = new URL(url);
    if (searchParams.get('series_ticker') === 'KXPRESSTATE') {
      asked.push('series');
      return series() as T;
    }
    if (pathname.endsWith('/events')) return { events: [] } as T;
    const ticker = pathname.split('/events/')[1];
    if (ticker.includes('-28')) asked.push(ticker);
    return (recorded.events[ticker] ?? null) as T;
  };
  return { asked, fetcher };
};

test('many events of one series are read in one request, and a missing one is looked up by itself', async () => {
  const { asked, fetcher } = fakeKalshi(() => ({ events: [...states.slice(0, 4), 'KXPRESSTATE-WY-28'].map(stateEvent) }));
  const notes: string[] = [];
  const { markets, failed } = await buildCatalog('https://kalshi.test/v2', fetcher, (note) => notes.push(note), [...states, 'KXDPRESPRIMARY-28NH']);
  assert.equal(failed, 0);
  assert.deepEqual(asked, ['series', 'KXPRESSTATE-MI-28', 'KXDPRESPRIMARY-28NH']);
  assert.deepEqual([...new Set(markets.map((market) => market.race))],
    ['PA-PRES-2028', 'OH-PRES-2028', 'GA-PRES-2028', 'NV-PRES-2028', 'NH-PRES-PRIMARY-D-2028'], 'Wyoming was not asked for');
  assert.ok(notes.includes('followed event KXPRESSTATE-MI-28 was not found'));
});

test('a series that fails costs one lookup, and its events are not reported as gone', async () => {
  const { asked, fetcher } = fakeKalshi(() => { throw new Error('Kalshi REST returned 429'); });
  const notes: string[] = [];
  const { failed } = await buildCatalog('https://kalshi.test/v2', fetcher, (note) => notes.push(note), states);
  assert.equal(failed, 1);
  assert.deepEqual(asked, ['series']);
  assert.ok(!notes.some((note) => note.includes('KXPRESSTATE')));
});

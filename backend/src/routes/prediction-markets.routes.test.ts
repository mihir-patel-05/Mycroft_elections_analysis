import assert from 'node:assert/strict';
import { test } from 'node:test';

test('history queries take race keys and a day count', async () => {
  process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';
  const { historyQuery } = await import('./prediction-markets.routes.js');
  const parsed = historyQuery.parse({ race: 'pa-07, PA-SEN,US-HOUSE,PA-07' });
  assert.deepEqual(parsed.race.map((ref) => ref.race), ['PA-07', 'PA-SEN', 'US-HOUSE']);
  assert.equal(parsed.days, 14);
  assert.equal(historyQuery.parse({ race: 'DE-00', days: '30' }).days, 30);
  for (const query of [{ race: 'XX-99' }, { race: 'PA-07', days: '31' }, { race: 'PA-07', days: '0' }, { race: ',' }, {}]) {
    assert.equal(historyQuery.safeParse(query).success, false, JSON.stringify(query));
  }
  const tooMany = Array.from({ length: 17 }, (_, i) => `PA-${String(i + 1).padStart(2, '0')}`)
    .concat(Array.from({ length: 38 }, (_, i) => `TX-${String(i + 1).padStart(2, '0')}`), Array.from({ length: 9 }, (_, i) => `AZ-0${i + 1}`));
  assert.equal(historyQuery.safeParse({ race: tooMany.join(',') }).success, false);
  // Many races or a long window, not both.
  const sixty = tooMany.slice(0, 60).join(',');
  assert.equal(historyQuery.safeParse({ race: sixty, days: '14' }).success, true);
  assert.equal(historyQuery.safeParse({ race: sixty, days: '15' }).success, false);
  assert.equal(historyQuery.safeParse({ race: tooMany.slice(0, 28).join(','), days: '30' }).success, true);
});

test('movers queries default to 24 hours nationally', async () => {
  process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';
  const { moversQuery } = await import('./prediction-markets.routes.js');
  assert.deepEqual(moversQuery.parse({}), { window: '24h', limit: 10 });
  assert.deepEqual(moversQuery.parse({ window: '7d', state: 'pa', limit: '5' }), { window: '7d', state: 'PA', limit: 5 });
  for (const query of [{ window: '30d' }, { state: 'XX' }, { limit: '0' }, { limit: '51' }]) {
    assert.equal(moversQuery.safeParse(query).success, false, JSON.stringify(query));
  }
});

test('only a Kalshi event ticker becomes part of a Kalshi address', async () => {
  process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';
  const { getPredictionMarkets } = await import('../services/prediction-markets.service.js');
  const { env } = await import('../config/env.js');
  const realFetch = globalThis.fetch;
  let asked: string[] = [];
  globalThis.fetch = (async (url: string) => { asked.push(url); return new Response('{}', { status: 404 }); }) as unknown as typeof fetch;
  const national = ['CONTROLH-2026', 'CONTROLS-2026'];
  const address = (ticker: string) => `${env.KALSHI_REST_URL}/events/${ticker}?with_nested_markets=true`;
  try {
    for (const [state, district] of [['PA/../../x', null], ['PA?x=1', null], ['@other.example/', null], ['pa', null], ['PA', '07/../x']] as const) {
      asked = [];
      assert.equal((await getPredictionMarkets(state, district)).providerStatus.KALSHI, 'unavailable');
      const allowed = [...national, 'SENATEPA-26', 'SENATEPAS-26'].map(address);
      assert.deepEqual(asked.filter((url) => !allowed.includes(url)), [], `${state} ${district}`);
    }
    asked = [];
    assert.equal((await getPredictionMarkets('PA', '07')).providerStatus.KALSHI, 'available');
    assert.deepEqual(asked, [...national, 'SENATEPA-26', 'SENATEPAS-26', 'KXHOUSERACE-PA07-26', 'HOUSEPA7-26', 'KXPAELECTION-2607'].map(address));
  } finally {
    globalThis.fetch = realFetch;
  }
});

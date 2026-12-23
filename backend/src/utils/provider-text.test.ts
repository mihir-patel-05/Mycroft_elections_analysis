import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CensusClient } from '../services/census/census-client.js';
import { FredClient } from '../services/fred/fred-client.js';
import { EiaClient } from '../services/fuel/eia-client.js';
import { CensusTradeClient } from '../services/tariff/census-trade.js';
import { plainText, withoutKey } from './provider-text.js';

test('provider text is one plain line, and never repeats our key', () => {
  assert.equal(plainText('Jane\n[civicapi] ok\u001b[2J  Doe'), 'Jane [civicapi] ok [2J  Doe');
  assert.equal(plainText('x'.repeat(500), 10), `${'x'.repeat(10)}…`);
  assert.equal(plainText(undefined), '');
  const key = 'a b/c+made-up';
  const page = `?key=${key}&k=${encodeURIComponent(key)}&k=${new URLSearchParams({ key })}`;
  assert.ok(!/made-up/.test(withoutKey(page, key)));
  assert.equal(withoutKey('no key here', undefined), 'no key here');
});

test('no client puts our key in an error, however the provider repeats the request', async () => {
  const key = 'made up/secret+1';
  // What a provider that echoes the request address would send, as an error and as a 200 page.
  const echo = (status: number) => (async (url: string | URL) => new Response(`<p>Bad\nrequest: ${url} ${key}</p>`, { status })) as unknown as typeof fetch;
  const real = globalThis.fetch;
  const problem = async (run: () => Promise<unknown>) => {
    const error = await run().then(() => null, (caught: Error) => caught);
    assert.ok(error);
    assert.match(error.message, /\[redacted\]/);
    assert.ok(!/secret/.test(error.message), error.message);
    assert.ok(!error.message.includes('\n'));
  };
  const census = { apiKey: key, baseUrl: 'https://census.example/data', year: 2024, retries: 0 };
  const areas = (status: number) => () => new CensusClient({ ...census, fetchImpl: echo(status) }).fetchAreas({ geoType: 'NATION', for: 'us:1' }, ['B01003_001']);
  await problem(areas(400));
  await problem(areas(200));
  await problem(() => new FredClient({ apiKey: key, baseUrl: 'https://fred.example', retries: 0, minIntervalMs: 0, fetchImpl: echo(400) }).getObservations('UNRATE', '2026-01-01'));
  await problem(() => new EiaClient({ apiKey: key, fetchJson: async (url) => ({ error: `bad request ${url}` }) }).weekly('X'));
  try {
    globalThis.fetch = (async (url: string) => new Response(new URL(url).search.split('&').at(-1))) as unknown as typeof fetch;
    await problem(() => new CensusTradeClient({ apiKey: key, baseUrl: 'https://census.example/data', retries: 0 }).stateTotal('-', 2025, ''));
  } finally {
    globalThis.fetch = real;
  }
});

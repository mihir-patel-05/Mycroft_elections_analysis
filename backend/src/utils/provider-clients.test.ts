import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

const MB = 1024 * 1024;

/** `/big/...` streams past every client's cap; anything else redirects to `elsewhere`. */
async function hostileProvider() {
  const elsewhere: string[] = [];
  const requests: string[] = [];
  const other = createServer((request, response) => { elsewhere.push(request.url ?? ''); response.end('{}'); });
  await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
  const chunk = Buffer.alloc(MB, ' ');
  const server = createServer((request, response) => {
    requests.push(request.url ?? '');
    if (!request.url?.startsWith('/big')) {
      return void response.writeHead(302, { Location: `http://127.0.0.1:${(other.address() as AddressInfo).port}/internal` }).end();
    }
    let sent = 0;
    const write = () => {
      while (sent < 60 && !response.destroyed) {
        sent++;
        if (!response.write(chunk)) return void response.once('drain', write);
      }
      response.end();
    };
    write();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    elsewhere,
    requests,
    close: () => { for (const item of [server, other]) { item.closeAllConnections(); item.close(); } },
  };
}

test('every provider client refuses an oversized answer and a redirect to another host', async () => {
  const provider = await hostileProvider();
  process.env.FEC_API_KEY = 'made-up';
  process.env.FEC_API_BASE_URL = provider.base;
  process.env.KALSHI_REST_URL = provider.base;
  try {
    const { CensusClient } = await import('../services/census/census-client.js');
    const { FredClient } = await import('../services/fred/fred-client.js');
    const { EiaClient } = await import('../services/fuel/eia-client.js');
    const { CensusTradeClient } = await import('../services/tariff/census-trade.js');
    const { VoteHubClient } = await import('../services/polls/votehub-client.js');
    const { DistrictLookupService } = await import('../services/district-lookup.service.js');
    const { CivicApiClient } = await import('../features/election-results/civicapi/client.js');
    const { getJson: kalshiJson } = await import('../services/kalshi/live-feed.js');
    const { FECClient } = await import('../config/fec-client.js');
    const fec = new FECClient();

    const clients: Record<string, (baseUrl: string) => Promise<unknown>> = {
      census: (baseUrl) => new CensusClient({ baseUrl, year: 2024, retryDelayMs: 1 }).fetchAreas({ geoType: 'NATION', for: 'us:1' }, ['B01003_001']),
      fred: (baseUrl) => new FredClient({ baseUrl, retryDelayMs: 1, minIntervalMs: 0 }).getObservations('UNRATE', '2026-01-01'),
      eia: (baseUrl) => new EiaClient({ apiKey: 'made-up', baseUrl }).weekly('EMM_EPM0_PTE_NUS_DPG'),
      trade: (baseUrl) => new CensusTradeClient({ baseUrl, retryDelayMs: 1 }).stateTotal('-', 2025, 'MI'),
      votehub: (baseUrl) => new VoteHubClient({ baseUrl, retryDelayMs: 1, minIntervalMs: 0 }).getPolls('us-senator'),
      geocodio: (baseUrl) => new DistrictLookupService({ apiKey: 'made-up', baseUrl, dailyLookupLimit: 100 }).lookupAddress('1 Main St'),
      civicapi: (baseUrl) => new CivicApiClient({ baseUrl, timeoutMs: 20_000, maxRps: 1000, sleep: async () => {} }).get('race/1'),
      kalshi: (baseUrl) => kalshiJson(`${baseUrl}/events/X`),
    };
    for (const [name, ask] of Object.entries(clients)) {
      for (const path of ['', '/big']) {
        provider.requests.length = 0;
        await assert.rejects(ask(`${provider.base}${path}`), name === 'geocodio' ? /unavailable/ : /redirected to an address|sent more than/, `${name}${path}`);
        assert.equal(provider.requests.length, 1, `${name}${path} asked again after a refusal`);
      }
    }
    // axios: its limiter tries a failed request again, so only the refusal is checked.
    const raw = (fec as unknown as { client: { get(path: string): Promise<unknown> } }).client;
    await assert.rejects(raw.get('/candidates/'), /redirected to an address/);
    await assert.rejects(raw.get('/big'), /maxContentLength/);
    assert.deepEqual(provider.elsewhere, [], 'nothing reached the other host');
  } finally {
    provider.close();
  }
});

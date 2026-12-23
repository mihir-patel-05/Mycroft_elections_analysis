import { expect, test, type APIRequestContext } from '@playwright/test';
import { apiUrl, webUrl } from '../env';

/**
 * The built API, in production mode, on a database that holds the migrations and the fictional
 * day 0 fixture. Every outside provider is unreachable (see playwright.config.ts).
 */
let api: APIRequestContext;

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: apiUrl });
});

test.afterAll(async () => {
  await api.dispose();
});

test.describe('health', () => {
  test('liveness answers without the database', async () => {
    const response = await api.get('/api/health/live');
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ok' });
  });

  // Railway's healthcheck (backend/railway.toml) and the original /api/health monitor.
  for (const path of ['/api/health/ready', '/api/health']) {
    test(`${path} reports the database connected`, async () => {
      const response = await api.get(path);
      expect(response.status()).toBe(200);
      expect(await response.json()).toMatchObject({ status: 'ok', database: 'connected' });
    });
  }
});

test.describe('response headers', () => {
  test('security headers are set and Express is not advertised', async () => {
    const headers = (await api.get('/api/health/live')).headers();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['strict-transport-security']).toBe('max-age=31536000');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['x-powered-by']).toBeUndefined();
  });

  test('CORS allows the web app and no other origin', async () => {
    const allowed = await api.get('/api/health/live', { headers: { Origin: webUrl } });
    expect(allowed.headers()['access-control-allow-origin']).toBe(webUrl);

    const refused = await api.get('/api/health/live', { headers: { Origin: 'https://example.invalid' } });
    expect(refused.status()).toBe(200);
    expect(refused.headers()['access-control-allow-origin']).toBeUndefined();

    // Development origins must not be allowed in production.
    const local = await api.get('/api/health/live', { headers: { Origin: 'http://localhost:5173' } });
    expect(local.headers()['access-control-allow-origin']).toBeUndefined();
  });
});

test.describe('lists on an empty database', () => {
  const emptyPage = { data: [], pagination: { page: 1, total: 0, totalPages: 0, hasNext: false, hasPrev: false } };

  test('candidates', async () => {
    const response = await api.get('/api/candidates');
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject(emptyPage);
  });

  test('elections', async () => {
    const response = await api.get('/api/elections');
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject(emptyPage);
  });

  test('elections by state', async () => {
    const counts = await api.get('/api/elections/states/counts');
    expect(counts.status()).toBe(200);
    expect(await counts.json()).toMatchObject({ cycle: 2026, states: [] });

    const state = await api.get('/api/elections/states/PA');
    expect(state.status()).toBe(200);
    expect(await state.json()).toMatchObject({ state: 'PA', elections: [], count: 0 });
  });

  test('deadlines', async () => {
    const response = await api.get('/api/deadlines');
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ deadlines: [] });
  });

  test('outside spending for a race is an empty total, not an error', async () => {
    const response = await api.get('/api/outside-spending/race?state=PA&office=H&district=07');
    expect(response.status()).toBe(200);
    expect((await response.json()).data).toMatchObject({ state: 'PA', office: 'H', district: '07', candidates: [], total: 0 });
  });

  test('market movers with no price history', async () => {
    const response = await api.get('/api/prediction-markets/movers');
    expect(response.status()).toBe(200);
    expect((await response.json()).data).toMatchObject({ asOf: null, movers: [] });
  });
});

test.describe('data that has not been loaded says so', () => {
  // A missing dataset must never read as zero (PLAN.md, section 1: numbers come from code).
  const notLoaded: Array<[string, number]> = [
    ['/api/indicators', 404],
    ['/api/polls?race=PA-07', 404],
    ['/api/polls/averages?races=PA-SEN,PA-07', 404],
    ['/api/cost-of-living', 503],
  ];
  for (const [path, status] of notLoaded) {
    test(path, async () => {
      const response = await api.get(path);
      expect(response.status()).toBe(status);
      expect(await response.json()).toMatchObject({ code: 'NOT_LOADED' });
    });
  }

  test('news answers 404 while it is turned off', async () => {
    expect((await api.get('/api/news/top')).status()).toBe(404);
  });
});

test.describe('static catalogs', () => {
  test('lobbies', async () => {
    const response = await api.get('/api/lobbies');
    expect(response.status()).toBe(200);
    const { lobbies } = await response.json();
    expect(lobbies.length).toBeGreaterThan(0);
    expect(lobbies[0]).toEqual(expect.objectContaining({ id: expect.any(String), name: expect.any(String) }));
  });

  test('live streams seeded by the migrations', async () => {
    const response = await api.get('/api/live-streams');
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.shown).toBe(true);
    expect(body.streams.length).toBeGreaterThan(0);
    for (const stream of body.streams) expect(stream.watchUrl).toMatch(/^https:\/\//);
  });

  test('War Room flags', async () => {
    const response = await api.get('/api/war-room/flags');
    expect(response.status()).toBe(200);
    const { flags } = await response.json();
    expect(Object.keys(flags).length).toBeGreaterThan(0);
    for (const value of Object.values(flags)) expect(typeof value).toBe('boolean');
  });

  test('tariff exposure publishes its method even with no data', async () => {
    const response = await api.get('/api/cost-of-living/tariff-exposure');
    expect(response.status()).toBe(200);
    expect((await response.json()).method).toMatchObject({ version: 'tariff-exposure-v1' });
  });
});

test.describe('results API (v1) serves the fictional fixture', () => {
  test('bootstrap lists the fixture state and its contest', async () => {
    const response = await api.get('/api/v1/bootstrap');
    expect(response.status()).toBe(200);
    const { data } = await response.json();
    expect(data.manifest.states).toEqual([expect.objectContaining({ code: 'ZZ' })]);
    expect(data.results.length).toBeGreaterThan(0);
  });

  test('a contest returns its current snapshot', async () => {
    const response = await api.get('/api/v1/contests/mock-contest-zz-house-00/results/current');
    expect(response.status()).toBe(200);
    const { data } = await response.json();
    expect(data.snapshotId).toEqual(expect.any(String));
    expect(data.election).toMatchObject({ id: 'mock-election-event-2026-zz', cycle: 2026 });
  });

  test('source status marks the fixture as mock data', async () => {
    const response = await api.get('/api/v1/sources/status');
    expect(response.status()).toBe(200);
    const { data } = await response.json();
    expect(data.sources).toEqual(expect.arrayContaining([expect.objectContaining({ providerKey: 'fictional-day0-fixture', isMock: true })]));
  });

  test('an unknown contest is 404', async () => {
    expect((await api.get('/api/v1/contests/no-such-contest/results/current')).status()).toBe(404);
  });
});

test.describe('errors', () => {
  test('bad input is 400 with a message, never 500', async () => {
    for (const path of ['/api/demographics', '/api/demographics/map', '/api/prediction-markets/history', '/api/polls', '/api/polls/averages', '/api/districts/lookup?address=x']) {
      const response = await api.get(path);
      expect(response.status(), path).toBe(400);
      expect((await response.json()).error, path).toEqual(expect.any(String));
    }
  });

  test('an unknown route is a JSON 404', async () => {
    const response = await api.get('/api/no-such-route');
    expect(response.status()).toBe(404);
    expect(await response.json()).toMatchObject({ error: 'Not Found' });
  });

  test('admin, research and sync routes refuse a request without credentials', async () => {
    expect((await api.get('/api/admin/stats')).status()).toBe(401);
    expect((await api.get('/api/research/races')).status()).toBe(401);
    expect((await api.post('/api/sync/all', { data: {} })).status()).toBe(401);
    expect((await api.post('/api/sync/all', { data: {}, headers: { 'x-sync-key': 'wrong-key' } })).status()).toBe(401);
  });
});

test.describe('outside providers down', () => {
  // With every provider unreachable the API may say a feature is unavailable, but it must answer.
  const providerBacked = ['/api/prediction-markets', '/api/prediction-markets/kalshi/board', '/api/early-vote', '/api/polls/national'];
  for (const path of providerBacked) {
    test(`${path} answers without crashing`, async () => {
      const response = await api.get(path, { timeout: 30_000 });
      expect(response.status(), `${path} answered ${response.status()}`).not.toBe(500);
      expect(response.headers()['content-type']).toContain('application/json');
    });
  }

  test('the API is still ready afterwards', async () => {
    const response = await api.get('/api/health/ready');
    expect(response.status()).toBe(200);
  });
});

// Google sign-in (specs/015-google-sign-in) is switched off here, as it ships: nothing is written and nothing cached.
test.describe('Google sign-in while switched off', () => {
  test('each route answers 503, no-store, and sets no cookie', async () => {
    for (const response of [
      await api.post('/api/auth/google', { data: { credential: 'a.b.c' } }),
      await api.get('/api/auth/me'),
      await api.post('/api/auth/logout', { data: {} }),
    ]) {
      expect(response.status()).toBe(503);
      expect(response.headers()['cache-control']).toBe('no-store');
      expect(response.headers()['set-cookie']).toBeUndefined();
      expect(await response.json()).toEqual({ error: 'Sign-in is not configured' });
    }
  });

  test('the researcher login beside it is unchanged', async () => {
    const response = await api.get('/api/auth/researcher/me');
    expect(response.status()).toBe(401);
  });
});

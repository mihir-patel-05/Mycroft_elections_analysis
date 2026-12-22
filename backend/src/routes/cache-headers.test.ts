import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { Express, Request, Response, Router } from 'express';
import type { CachePolicy } from '../utils/v1-http.js';

/**
 * Phase 1 step 1.2: every GET under /api sends a Cache-Control. Public reads name a policy, everything else, and
 * every error, is no-store. These tests read every GET from the mounted routers, so a new route without a policy
 * fails here.
 */

// The mock results fixtures, so the results routes answer 200 without a database; and no feature that would call a
// third-party API on a request.
process.env.DATABASE_URL ||= 'postgresql://unused:unused@localhost:5432/unused';
process.env.FEATURE_ELECTION_DASHBOARD = 'true';
process.env.RESULTS_READ_SOURCE = 'fixtures';
process.env.RESULTS_PROVIDER_MOCK_ENABLED = 'true';
process.env.WHITEHALL_API_ENABLED = 'true';
process.env.NATIONAL_POLLS_ENABLED = 'false';
process.env.EARLY_VOTE_ENABLED = 'false';
delete process.env.GEOCODIO_API_KEY;

/** Answers for the signed-in or the operators: admin, researcher, sync. Never public. */
const PRIVATE_PREFIXES = ['/api/admin', '/api/research', '/api/auth', '/api/sync'];
const isPrivatePath = (path: string) => PRIVATE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

/** Routes the HTTP walk leaves to their own test: the stream stays open, and these two call Kalshi and Geocodio. */
const NOT_REQUESTED = new Set(['/api/prediction-markets/kalshi/stream', '/api/prediction-markets', '/api/districts/lookup']);

interface Layer {
  regexp: RegExp;
  handle: ((...args: unknown[]) => unknown) & { stack?: Layer[]; cachePolicy?: CachePolicy };
  route?: { path: string | string[]; methods: Record<string, boolean>; stack: Layer[] };
}

interface GetRoute {
  path: string;
  policy: CachePolicy | null;
}

/** Express 4 keeps a mount path only as a RegExp: `/^\/candidates\/?(?=\/|$)/i`. */
function mountPath(regexp: RegExp) {
  if (regexp.source === '^\\/?(?=\\/|$)') return '';
  const path = regexp.source.replace(/^\^/, '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/');
  assert.match(path, /^(\/[\w-]+)+$/, `could not read the mount path from ${regexp}`);
  return path;
}

function getRoutes(router: { stack: Layer[] }, prefix: string): GetRoute[] {
  const found: GetRoute[] = [];
  for (const layer of router.stack) {
    if (layer.route) {
      if (!layer.route.methods.get) continue;
      const policy = layer.route.stack.find((inner) => inner.handle.cachePolicy)?.handle.cachePolicy ?? null;
      for (const path of [layer.route.path].flat()) found.push({ path: `${prefix}${path === '/' ? '' : path}`, policy });
    } else if (layer.handle.stack) {
      found.push(...getRoutes(layer.handle as unknown as { stack: Layer[] }, `${prefix}${mountPath(layer.regexp)}`));
    }
  }
  return found;
}

let routes: GetRoute[];
let policies: typeof import('../utils/v1-http.js').CACHE_POLICIES;
let app: Express;
let server: ReturnType<Express['listen']>;
let base: string;

before(async () => {
  const { default: express } = await import('express');
  const { default: api } = await import('./index.js');
  const v1 = await import('../utils/v1-http.js');
  policies = v1.CACHE_POLICIES;
  routes = getRoutes(api as unknown as Router & { stack: Layer[] }, '/api');
  // As server.ts mounts them.
  app = express();
  app.use(v1.cacheDefaults);
  app.use('/api', api);
  app.use((_req: Request, res: Response) => { res.status(404).json({ error: 'Not Found' }); });
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.close();
  const { prisma } = await import('../config/database.js');
  await prisma.$disconnect();
});

test('the walk finds the routers and their GETs', () => {
  const paths = routes.map((route) => route.path);
  for (const path of ['/api/health', '/api/candidates', '/api/candidates/:id', '/api/v1/bootstrap', '/api/v1/compare', '/api/v1/replay/:year', '/api/polls', '/api/admin/stats', '/api/admin/polls/review', '/api/research/races', '/api/sync/status']) {
    assert(paths.includes(path), `${path} is mounted`);
  }
  assert(routes.length >= 60, `found ${routes.length} GETs`);
});

test('every public GET names a cache policy, and no private GET is public', () => {
  const missing = routes.filter((route) => !isPrivatePath(route.path) && !route.policy).map((route) => route.path);
  assert.deepEqual(missing, [], 'public GETs without cache(...)');
  const leaking = routes.filter((route) => isPrivatePath(route.path) && route.policy && route.policy !== 'private').map((route) => `${route.path} (${route.policy})`);
  assert.deepEqual(leaking, [], 'private GETs with a public policy');
});

test('each kind of data has the policy it should', () => {
  const policyOf = (path: string) => routes.find((route) => route.path === path)?.policy;
  const expected: Record<string, CachePolicy> = {
    '/api/health': 'private',
    '/api/health/ready': 'private',
    '/api/health/live': 'private',
    '/api/districts/lookup': 'private',
    '/api/prediction-markets/kalshi/stream': 'stream',
    '/api/prediction-markets/kalshi/board': 'live',
    '/api/prediction-markets': 'live',
    '/api/v1/bootstrap': 'live',
    '/api/v1/contests/:id/results/current': 'live',
    '/api/early-vote': 'short',
    '/api/war-room/flags': 'short',
    '/api/live-streams': 'short',
    '/api/v1/field/:year': 'short',
    '/api/candidates': 'standard',
    '/api/elections': 'standard',
    '/api/polls': 'standard',
    '/api/news/top': 'standard',
    '/api/prediction-markets/history': 'standard',
    '/api/v1/elections': 'standard',
    '/api/v1/replay/:year': 'standard',
    '/api/v1/news/:year': 'standard',
    '/api/demographics': 'stable',
    '/api/demographics/map': 'stable',
    '/api/cost-of-living/tariff-exposure': 'stable',
    '/api/lobbies': 'stable',
  };
  for (const [path, policy] of Object.entries(expected)) assert.equal(policyOf(path), policy, path);
});

const SAMPLE_PARAMS: Record<string, string> = { year: '2026', code: 'PA-SEN', state: 'PA', fips: '42001', id: 'no-such-id' };
const concrete = (path: string) => path.replace(/:(\w+)/g, (_match, name: string) => SAMPLE_PARAMS[name] ?? 'x');

test('over HTTP, every GET sends Cache-Control: its policy on success, no-store on an error', async () => {
  const logged = console.error;
  console.error = () => {};
  const seen: string[] = [];
  try {
    for (const route of routes) {
      if (NOT_REQUESTED.has(route.path)) continue;
      const response = await fetch(`${base}${concrete(route.path)}`, { signal: AbortSignal.timeout(10_000) });
      await response.arrayBuffer();
      const header = response.headers.get('cache-control');
      const label = `${route.path} answered ${response.status} with ${header}`;
      seen.push(label);
      assert(header, label);
      if (response.status >= 400 || isPrivatePath(route.path) || route.policy === 'private') assert.equal(header, 'no-store', label);
      else if (route.path === '/api/v1/compare') assert(header === policies.standard || header === policies.stable, label);
      else assert.equal(header, policies[route.policy!], label);
    }
  } finally {
    console.error = logged;
  }
  assert(seen.length >= 50, `requested ${seen.length} GETs`);
  // Without a database most of these are errors; the mock results always answer, so the public path is checked too.
  assert(seen.some((label) => label.startsWith('/api/v1/bootstrap answered 200')), seen.join('\n'));
});

test('an unknown route, a refused admin read and a mock results read', async () => {
  const get = async (path: string, headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}${path}`, { headers });
    await response.arrayBuffer();
    return [response.status, response.headers.get('cache-control')];
  };
  assert.deepEqual(await get('/api/no-such-route'), [404, 'no-store']);
  assert.deepEqual(await get('/api/admin/stats'), [401, 'no-store']);
  assert.deepEqual(await get('/api/research/races'), [401, 'no-store']);
  assert.deepEqual(await get('/api/v1/bootstrap'), [200, policies.live]);
  assert.deepEqual(await get('/api/prediction-markets/kalshi/board'), [200, policies.live]);
  assert.deepEqual(await get('/api/health/live'), [200, 'no-store']);
});

test('the live price stream is never stored or transformed', async () => {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/prediction-markets/kalshi/stream`, { signal: controller.signal });
  try {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/event-stream');
    assert.equal(response.headers.get('cache-control'), policies.stream);
    assert.match(response.headers.get('cache-control')!, /no-store/);
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
  } finally {
    controller.abort();
    await response.body?.cancel().catch(() => {});
  }
});

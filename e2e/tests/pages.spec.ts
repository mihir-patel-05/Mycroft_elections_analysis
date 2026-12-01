import { expect, test, type Page } from '@playwright/test';
import { apiUrl, webUrl } from '../env';

/**
 * Every screen of the built web app, loaded in a real browser against the built API.
 *
 * The lint and type checks cannot see a screen that throws while it draws (the web app's TypeScript
 * is not strict), and unit tests do not mount whole pages. So each route here must draw without an
 * uncaught error, without the error boundary's reload screen, without a missing script or data
 * file, and without the API answering 500.
 *
 * Requests to other sites (map tiles, video embeds) are refused, so a run does not depend on them and
 * the screens are checked with those sites down. Font stylesheets are answered empty; see `watch`.
 */
const ROUTES: Array<{ path: string; text: RegExp }> = [
  { path: '/', text: /\S/ },
  { path: '/classic', text: /\S/ },
  { path: '/elections', text: /\S/ },
  { path: '/elections/PA', text: /\S/ },
  { path: '/candidates', text: /\S/ },
  { path: '/voter-resources', text: /\S/ },
  { path: '/about', text: /\S/ },
  { path: '/simulator', text: /\S/ },
  { path: '/simulator/midterms', text: /\S/ },
  { path: '/news', text: /\S/ },
  { path: '/research/login', text: /\S/ },
  // Whitehall, still at /war-room in the code.
  { path: '/war-room', text: /\S/ },
  { path: '/war-room/map', text: /\S/ },
  { path: '/war-room/night', text: /\S/ },
  { path: '/war-room/signals', text: /\S/ },
  { path: '/war-room/early-vote', text: /\S/ },
  { path: '/war-room/news', text: /\S/ },
  { path: '/war-room/sim', text: /\S/ },
  { path: '/war-room/sim/ec', text: /\S/ },
  { path: '/war-room/wall', text: /\S/ },
  { path: '/war-room/race/PA-07', text: /\S/ },
  { path: '/war-room/race/GA-SEN', text: /\S/ },
];

const SUSPENSE_FALLBACK = /^Loading (dashboard|simulator|top stories|War Room)…$/;

interface Problems {
  pageErrors: string[];
  missingFiles: string[];
  serverErrors: string[];
  /** What the error boundary logged when it caught a render error. */
  boundaryErrors: string[];
}

/** Records what went wrong while a page was open, and refuses requests to other sites. */
async function watch(page: Page): Promise<Problems> {
  const problems: Problems = { pageErrors: [], missingFiles: [], serverErrors: [], boundaryErrors: [] };

  await page.route(
    (url) => url.origin !== webUrl && url.origin !== apiUrl && url.protocol.startsWith('http'),
    (route) => {
      // The app's stylesheets @import Google Fonts. Chrome fails a stylesheet whose @import fails, and
      // a lazy screen whose stylesheet fails lands on the error boundary, so answer those with an
      // empty stylesheet. (In production that means the War Room needs fonts.googleapis.com.)
      if (route.request().resourceType() === 'stylesheet') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
      return route.abort('blockedbyclient');
    },
  );
  page.on('pageerror', (error) => problems.pageErrors.push(error.stack ?? error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('[ErrorBoundary]')) problems.boundaryErrors.push(message.text());
  });
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === webUrl && response.status() >= 400) problems.missingFiles.push(`${response.status()} ${url.pathname}`);
    if (url.origin === apiUrl && response.status() === 500) problems.serverErrors.push(`500 ${url.pathname}${url.search}`);
  });
  return problems;
}

/** Waits for the lazy screen to replace its loading line, then for its first requests to settle. */
async function settle(page: Page) {
  await expect(page.locator('#root')).not.toBeEmpty();
  await expect.poll(async () => SUSPENSE_FALLBACK.test((await page.locator('#root').innerText()).trim()), { timeout: 20_000 }).toBe(false);
  // Screens keep event streams and timers open, so "network idle" never comes. Give effects time to run.
  await page.waitForTimeout(2_000);
}

for (const route of ROUTES) {
  test(`${route.path} draws without errors`, async ({ page }) => {
    const problems = await watch(page);

    const response = await page.goto(route.path, { waitUntil: 'load' });
    expect(response?.status()).toBe(200);
    await settle(page);

    expect(problems.boundaryErrors, 'render errors caught by the error boundary').toEqual([]);
    await expect(page.getByRole('heading', { name: 'This page needs a reload' }), 'the error boundary is showing its reload screen').toHaveCount(0);
    await expect(page.locator('#root')).toHaveText(route.text);
    expect(problems.pageErrors, 'uncaught errors in the page').toEqual([]);
    expect(problems.missingFiles, 'scripts, styles or data files the web server could not serve').toEqual([]);
    expect(problems.serverErrors, 'API requests that answered 500').toEqual([]);
  });
}

test('an unknown address shows the not found page, not a blank screen', async ({ page }) => {
  const problems = await watch(page);
  await page.goto('/no-such-page');
  await settle(page);
  await expect(page.locator('#root')).toContainText(/not found|404/i);
  expect(problems.pageErrors).toEqual([]);
});

test('the home page reaches the API it was built for', async ({ page }) => {
  const seen: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(`${apiUrl}/api/`)) seen.push(new URL(request.url()).pathname);
  });
  await watch(page);
  await page.goto('/');
  await settle(page);
  expect(seen.length, 'the home page made no API request: was the web build given VITE_API_URL?').toBeGreaterThan(0);
});

test('moving between screens in one tab keeps working', async ({ page }) => {
  // A lazy screen that fails to import only shows up on client-side navigation.
  const problems = await watch(page);
  await page.goto('/');
  await settle(page);
  for (const path of ['/war-room', '/simulator/midterms', '/about', '/war-room/map', '/']) {
    await page.evaluate((to) => {
      window.history.pushState({}, '', to);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
    await settle(page);
    await expect(page.getByRole('heading', { name: 'This page needs a reload' }), `${path} hit the error boundary`).toHaveCount(0);
  }
  expect(problems.pageErrors).toEqual([]);
  expect(problems.missingFiles).toEqual([]);
});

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
  { path: '/classic', text: /\S/ },
  { path: '/elections', text: /\S/ },
  { path: '/elections/PA', text: /\S/ },
  { path: '/candidates', text: /\S/ },
  { path: '/voter-resources', text: /\S/ },
  { path: '/about', text: /\S/ },
  { path: '/research/login', text: /\S/ },
  // The pre-election monitor, which was the home page before Whitehall.
  { path: '/monitor', text: /\S/ },
];

/** Whitehall's screens and the title each sets. The title comes from the route list, so a screen that fails to mount is caught by its heading. */
const SCREENS: Array<{ path: string; title: string }> = [
  { path: '/', title: 'The result' },
  { path: '/map', title: 'Map' },
  { path: '/replay', title: 'Replay' },
  { path: '/compare', title: 'Compare' },
  { path: '/places', title: 'Places' },
  { path: '/places/PA', title: 'Pennsylvania' },
  { path: '/places/PA-07', title: 'PA-07' },
  { path: '/scorecard', title: 'Scorecard' },
  { path: '/races', title: 'Races' },
  { path: '/races/PA-07', title: 'PA-07' },
  { path: '/races/GA-SEN', title: 'GA-SEN' },
  { path: '/races/nonsense', title: 'Race not found' },
  { path: '/signals', title: 'Signals' },
  { path: '/night', title: 'Election night' },
  { path: '/night/wall', title: 'Election night wall' },
  { path: '/news', title: 'News' },
  { path: '/simulator', title: 'Electoral college simulator' },
  { path: '/simulator/midterms', title: 'Midterm simulator' },
  // Not in the tab strip, but still reachable by address.
  { path: '/early-vote', title: 'Early vote' },
  // The 2028 view.
  { path: '/2028', title: '2028 hub' },
  { path: '/2028/map', title: 'Your map' },
  { path: '/2028/primaries', title: 'Primaries' },
  { path: '/2028/news', title: 'News 2028' },
  { path: '/2028/forecast', title: 'Forecast' },
  { path: '/2028/scenarios', title: 'Scenarios' },
  { path: '/2028/paths', title: 'Paths to 270' },
  { path: '/2028/signals', title: 'Signal board' },
  { path: '/2028/track-record', title: 'Track record' },
  { path: '/2028/night', title: 'Election night 2028' },
];

/** Old War Room addresses, and where each lands now. The query string and hash come along. */
const MOVED: Array<{ from: string; to: string }> = [
  { from: '/war-room', to: '/' },
  { from: '/war-room/map?st=PA&lens=results', to: '/map?st=PA&lens=results' },
  { from: '/war-room/race/PA-07?days=30#polls', to: '/races/PA-07?days=30#polls' },
  { from: '/war-room/night', to: '/night' },
  { from: '/war-room/wall?layout=2', to: '/night/wall?layout=2' },
  { from: '/war-room/sim?chamber=house', to: '/simulator/midterms?chamber=house' },
  { from: '/war-room/sim/ec', to: '/simulator' },
  { from: '/election-dashboard?state=PA', to: '/monitor?state=PA' },
];

const SUSPENSE_FALLBACK = /^Loading (dashboard|Whitehall)…$|^Loading (screen|simulator)…$/m;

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
      // empty stylesheet. (In production that means the site needs fonts.googleapis.com.)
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

/** Opens an address and checks nothing broke on the way. */
async function opensCleanly(page: Page, path: string) {
  const problems = await watch(page);
  const response = await page.goto(path, { waitUntil: 'load' });
  expect(response?.status()).toBe(200);
  await settle(page);
  expect(problems.boundaryErrors, 'render errors caught by the error boundary').toEqual([]);
  await expect(page.getByRole('heading', { name: 'This page needs a reload' }), 'the error boundary is showing its reload screen').toHaveCount(0);
  expect(problems.pageErrors, 'uncaught errors in the page').toEqual([]);
  expect(problems.missingFiles, 'scripts, styles or data files the web server could not serve').toEqual([]);
  expect(problems.serverErrors, 'API requests that answered 500').toEqual([]);
}

for (const route of ROUTES) {
  test(`${route.path} draws without errors`, async ({ page }) => {
    await opensCleanly(page, route.path);
    await expect(page.locator('#root')).toHaveText(route.text);
  });
}

for (const screen of SCREENS) {
  test(`${screen.path} is the ${screen.title} screen in Whitehall's frame`, async ({ page }) => {
    await opensCleanly(page, screen.path);
    await expect(page).toHaveTitle(`${screen.title} · Whitehall`);
    await expect(page.getByRole('navigation', { name: 'Screens' })).toBeVisible();
    // Inside the frame's own <main>: an address whose screen does not mount leaves it empty.
    await expect(page.locator('main').getByRole('heading').first()).toBeVisible();
  });
}

for (const { from, to } of MOVED) {
  test(`${from} now opens ${to}`, async ({ page }) => {
    await opensCleanly(page, from);
    const [now, expected] = [new URL(page.url()), new URL(to, webUrl)];
    expect([now.pathname, now.hash]).toEqual([expected.pathname, expected.hash]);
    // A map adds its own view to the query, so look for what the link carried.
    expect(Object.fromEntries(now.searchParams)).toMatchObject(Object.fromEntries(expected.searchParams));
  });
}

test('an unknown address shows the not found page, not a blank screen', async ({ page }) => {
  const problems = await watch(page);
  for (const path of ['/no-such-page', '/map/no-such-page', '/replay/no-such-page', '/compare/no-such-page', '/scorecard/no-such-page', '/2028/no-such-page']) {
    await page.goto(path);
    await settle(page);
    await expect(page.locator('#root'), path).toContainText(/not found|404/i);
  }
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

test('the frame stays mounted while its screens change', async ({ page }) => {
  await watch(page);
  await page.goto('/');
  await settle(page);
  const tabs = page.getByRole('navigation', { name: 'Screens' });
  await tabs.evaluate((node) => { (node as HTMLElement).dataset.kept = 'yes'; });
  for (const name of ['Replay', 'Races', 'Signals']) {
    await tabs.getByRole('link', { name, exact: true }).click();
    await settle(page);
    await expect(tabs.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
  }
  await expect(tabs).toHaveAttribute('data-kept', 'yes');
});

test('the view switch changes the tabs and keeps the frame', async ({ page }) => {
  await watch(page);
  await page.goto('/');
  await settle(page);
  const views = page.getByRole('navigation', { name: 'View' });
  const tabs = page.getByRole('navigation', { name: 'Screens' });
  await expect(views.getByRole('link', { name: 'Historical election analysis' })).toHaveAttribute('aria-current', 'true');
  await views.getByRole('link', { name: '2028 forecast' }).click();
  await expect(page).toHaveURL(/\/2028$/);
  await expect(views.getByRole('link', { name: '2028 forecast' })).toHaveAttribute('aria-current', 'true');
  await expect(tabs.getByRole('link', { name: '2028 hub' })).toHaveAttribute('aria-current', 'page');
  await tabs.getByRole('link', { name: 'Forecast', exact: true }).click();
  await expect(page.locator('main')).toContainText('Forecasting features will be released soon');
  await views.getByRole('link', { name: 'Historical election analysis' }).click();
  await expect(tabs.getByRole('link', { name: 'The result' })).toHaveAttribute('aria-current', 'page');
});

test('moving between screens in one tab keeps working', async ({ page }) => {
  // A lazy screen that fails to import only shows up on client-side navigation.
  const problems = await watch(page);
  await page.goto('/');
  await settle(page);
  for (const path of ['/replay', '/simulator/midterms', '/about', '/map', '/monitor', '/war-room/night', '/']) {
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

// Google sign-in (specs/015-google-sign-in) ships switched off, and this build doesn't switch it on.
test('with sign-in switched off, Whitehall opens without a sign-in step and asks /api/auth nothing', async ({ page }) => {
  const auth: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(`${apiUrl}/api/auth/`) || request.url().startsWith('https://accounts.google.com/')) auth.push(request.url());
  });
  await opensCleanly(page, '/races/PA-07?from=x#polls');
  const now = new URL(page.url());
  expect(`${now.pathname}${now.search}${now.hash}`).toBe('/races/PA-07?from=x#polls');
  await expect(page.getByRole('navigation', { name: 'Screens' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Sign out/ })).toHaveCount(0);

  await page.goto('/login');
  await settle(page);
  await expect(page.locator('#root')).toContainText(/not found|404/i);
  expect(auth).toEqual([]);
});

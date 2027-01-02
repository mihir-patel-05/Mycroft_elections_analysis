import { randomBytes } from 'node:crypto';
import { config } from 'dotenv';
import { z } from 'zod';
import { deployedMode, usableResearcherSecret } from './deployed-mode.js';
import { refusedMadeUpData } from './made-up-data.js';
import { settingProblems } from './env-problems.js';
import { isPlaceholder } from './placeholders.js';
import { isSecureProviderUrl } from '../utils/provider-url.js';

config();

/**
 * The Kalshi events followed when KALSHI_TRACKED_EVENTS is not set (F-20, specs/019): the 2028 president by candidate,
 * party, matchup, exact result and place, both nominations, the popular vote, both chambers, and the first four
 * primaries of each party. Every ticker was open on Dec 21, 2026.
 */
const DEFAULT_TRACKED_EVENTS = [
  'KXPRESPERSON-28', 'KXPRESPARTY-2028', 'KXPOPVOTE-28', 'KXPRESNOMD-28', 'KXPRESNOMR-28',
  'KXPRESMATCHUP-28NOV07', 'KXPRESOUTCOME-28NOV07', 'CONTROLS-2028', 'CONTROLH-2028',
  ...('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC '
    + 'SD TN TX UT VT VA WA WV WI WY').split(' ').map((state) => `KXPRESSTATE-${state}-28`),
  ...['DC', 'ME01', 'ME02', 'NE01', 'NE02', 'NE03'].map((place) => `KXPRESDISTRICT-${place}-28`),
  ...['IA', 'NH', 'NV', 'SC'].flatMap((state) => [`KXDPRESPRIMARY-28${state}`, `KXRPRESPRIMARY-28${state}`]),
];

/** A data provider's address: https (or wss), or plain on this machine for a stub. Blank means the default. */
const providerUrl = (fallback: string, protocol: 'https' | 'wss' = 'https') => z.string().trim()
  .refine((value) => !value || isSecureProviderUrl(value, protocol)).transform((value) => value || fallback).default(fallback);

const envSchema = z.object({
  DATABASE_URL: z.string(),
  // The mock election dashboard must boot before external credentials exist.
  FEC_API_KEY: z.string().trim().optional(),
  FEC_API_BASE_URL: providerUrl('https://api.open.fec.gov/v1'),
  // Address → 2026 congressional district lookup. Without a key the lookup returns 503.
  GEOCODIO_API_KEY: z.string().trim().optional(),
  GEOCODIO_API_BASE_URL: providerUrl('https://api.geocod.io/v2'),
  // Billed lookups per UTC day before lookups are refused (free tier is 2,500).
  GEOCODIO_DAILY_LOOKUP_LIMIT: z.string().regex(/^\d+$/).default('2000'),
  // Census Data API for ACS demographics (`npm run sync:acs`). The sync needs an activated key:
  // Census answers keyless requests with a "Missing Key" page. The API server boots without it.
  CENSUS_API_KEY: z.string().trim().optional(),
  CENSUS_API_BASE_URL: providerUrl('https://api.census.gov/data'),
  // ACS 5-year vintage to sync and serve. 2024 covers 2020-2024 and uses 119th Congress districts.
  CENSUS_ACS_YEAR: z.string().regex(/^20\d{2}$/).default('2024'),
  // FRED (St. Louis Fed) economic data. Optional: the API server boots without it.
  FRED_API_KEY: z.string().trim().optional(),
  FRED_API_BASE_URL: providerUrl('https://api.stlouisfed.org/fred'),
  // Economic indicators: the twice-daily FRED sync and GET /api/indicators.
  ECON_INDICATORS_ENABLED: z.enum(['true', 'false']).default('true'),
  // Serve S&P 500 and VIX, whose FRED copies bar reproduction without permission. Off until licensing is cleared.
  FRED_RESTRICTED_SERIES_ENABLED: z.enum(['true', 'false']).default('false'),
  // Schedule E (outside spending) sync: days re-fetched in full each run, and the
  // most OpenFEC pages one run may request (it shares the FEC hourly budget).
  SCHEDULE_E_WINDOW_DAYS: z.string().regex(/^[1-9]\d*$/).default('30'),
  SCHEDULE_E_MAX_PAGES: z.string().regex(/^[1-9]\d*$/).default('300'),
  // Kalshi live prices. The WebSocket needs an API key id and its RSA private key
  // (inline PEM with \n escapes, or a file path). Without them the feed stays off
  // and /api/prediction-markets falls back to public REST quotes.
  KALSHI_LIVE_ENABLED: z.enum(['true', 'false']).default('false'),
  KALSHI_API_KEY_ID: z.string().trim().optional(),
  KALSHI_PRIVATE_KEY: z.string().optional(),
  KALSHI_PRIVATE_KEY_PATH: z.string().trim().optional(),
  KALSHI_WS_URL: providerUrl('wss://external-api-ws.kalshi.com/trade-api/ws/v2', 'wss'),
  KALSHI_REST_URL: providerUrl('https://external-api.kalshi.com/trade-api/v2'),
  // Hourly price history in market_snapshots, written while the live feed is connected.
  KALSHI_SNAPSHOTS_ENABLED: z.enum(['true', 'false']).default('true'),
  // Kalshi events the live feed follows beyond the 2026 races (F-20), comma-separated event tickers. Adding a
  // market is a change here, not in code. Empty follows none.
  KALSHI_TRACKED_EVENTS: z.string().default(DEFAULT_TRACKED_EVENTS.join(',')),
  // Every price change from the live feed, in market_ticks (F-20).
  KALSHI_TICKS_ENABLED: z.enum(['true', 'false']).default('true'),
  // Daily signal archive (F-50): each day's Kalshi prices and poll averages per race in signal_archive, hourly from
  // 12:05 to 11:05 PM New York time; each run adds only what the day is missing.
  SIGNAL_ARCHIVE_ENABLED: z.enum(['true', 'false']).default('true'),
  // Daily read of how each stored 2026 race market settled (#136). Needs no Kalshi key.
  KALSHI_SETTLEMENTS_ENABLED: z.enum(['true', 'false']).default('true'),
  // Read APIs over market_snapshots: price history and biggest movers.
  MARKET_HISTORY_ENABLED: z.enum(['true', 'false']).default('true'),
  // Polls live in their own PostgreSQL database, separate from DATABASE_URL. Without it
  // the poll sync is off and GET /api/polls answers 503; the rest of the API is unaffected.
  POLLS_DATABASE_URL: z.string().trim().optional(),
  // The VoteHub poll sync (every 3 hours) and GET /api/polls. Needs POLLS_DATABASE_URL too.
  POLLS_ENABLED: z.enum(['true', 'false']).default('true'),
  // GET /api/polls/national: presidential approval, favorability and the generic ballot, from the polls
  // database. With no polls database it reads VoteHub and keeps the answer in memory for 3 hours.
  NATIONAL_POLLS_ENABLED: z.enum(['true', 'false']).default('true'),
  // VoteHub's polling API: free, no key, CC BY 4.0 (credit VoteHub wherever polls are shown).
  VOTEHUB_API_BASE_URL: providerUrl('https://polling.votehub.com'),
  // News top stories (docs/plans/news-agents.md, "Scope change"): the Apify sync and GET /api/news/top.
  NEWS_ENABLED: z.enum(['true', 'false']).default('false'),
  APIFY_TOKEN: z.string().trim().optional(),
  // Google News actor chosen by the bake-off, e.g. "someone/google-news-scraper".
  APIFY_NEWS_ACTOR_ID: z.string().trim().optional(),
  // The actor's build number to run, e.g. "1.2.345", so its author can't change what runs. Unset, its newest build runs.
  APIFY_NEWS_ACTOR_BUILD: z.string().trim().optional(),
  // JSON object merged over the default actor input; null removes a field and "$QUERIES" is the query list.
  APIFY_NEWS_INPUT_JSON: z.string().optional(),
  // All-in price per 1,000 results, for the estimate that caps each run.
  APIFY_PRICE_PER_1000_USD: z.string().regex(/^\d+(\.\d+)?$/).default('2'),
  NEWS_RESULTS_PER_QUERY: z.string().regex(/^[1-9]\d*$/).default('25'),
  NEWS_DAILY_BUDGET_USD: z.string().regex(/^\d+(\.\d+)?$/).default('10'),
  NEWS_TOTAL_BUDGET_USD: z.string().regex(/^\d+(\.\d+)?$/).default('180'),
  // Agent 10 picks the top stories; without it (or without a key) code ranks them by coverage.
  NEWS_AGENTS_ENABLED: z.enum(['true', 'false']).default('false'),
  ANTHROPIC_API_KEY: z.string().trim().optional(),
  NEWS_PICKER_MODEL: z.string().trim().default('claude-opus-5-5'),
  // What Agent 10 may spend in 24 hours; past it, code ranks the stories.
  NEWS_AI_DAILY_BUDGET_USD: z.string().regex(/^\d+(\.\d+)?$/).default('3'),
  NEWS_TOP_STORIES_LIMIT: z.string().regex(/^[1-9]\d*$/).default('12'),
  // Run the news sync inside the API process with node-cron (Testing, until the cron-news service exists).
  NEWS_SCHEDULER_IN_PROCESS: z.enum(['true', 'false']).default('false'),
  NEWS_SYNC_CRON: z.string().default('7 */2 * * *'),
  // News about the 2028 presidential race (specs/021-2028-news): the daily search, GET /api/v1/news/2028 and the admin
  // list. Uses the APIFY_* settings above, with its own spend caps.
  NEWS_2028_ENABLED: z.enum(['true', 'false']).default('false'),
  NEWS_2028_SYNC_CRON: z.string().trim().default('15 6 * * *'),
  // The same for every search, whoever it is about.
  NEWS_2028_RESULTS_PER_QUERY: z.string().regex(/^[1-9]\d*$/).default('12'),
  // Apify spend caps: the last 24 hours, and the last 30 days.
  NEWS_2028_DAILY_BUDGET_USD: z.string().regex(/^\d+(\.\d+)?$/).default('0.95'),
  NEWS_2028_MONTHLY_BUDGET_USD: z.string().regex(/^\d+(\.\d+)?$/).default('30'),
  // AI labels, on top of the code's own. Off until the code's labels are measured. Needs ANTHROPIC_API_KEY.
  NEWS_2028_AI_ENABLED: z.enum(['true', 'false']).default('false'),
  NEWS_2028_AI_MODEL: z.string().trim().default('claude-haiku-5-5'),
  NEWS_2028_AI_DAILY_BUDGET_USD: z.string().regex(/^\d+(\.\d+)?$/).default('0.10'),
  PORT: z.string().default('3001'),
  // Railway deployments always run as production (deployed-mode.ts).
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  FEC_API_MAX_REQUESTS_PER_HOUR: z.string().default('1000'),
  // After the primaries, keep only general election candidates: the scheduled FEC
  // sync deletes primary losers and stops saving them (see services/primary-pruning).
  NOMINEES_ONLY: z.enum(['true', 'false']).default('false'),
  // General election ballot for every House and Senate race, from civicAPI's two aggregates
  // (services/ballot). Runs every 6 hours and after each FEC sync; nothing is written if an
  // aggregate looks incomplete.
  BALLOT_SYNC_ENABLED: z.enum(['true', 'false']).default('true'),
  CIVICAPI_BASE_URL: providerUrl('https://civicapi.org/api/v2'),
  CIVICAPI_HOUSE_RACE_ID: z.string().regex(/^\d+$/).default('87524'),
  CIVICAPI_SENATE_RACE_ID: z.string().regex(/^\d+$/).default('87528'),
  CIVICAPI_TIMEOUT_MS: z.string().regex(/^[1-9]\d*$/).default('20000'),
  ITEMIZED_COMMITTEES_PER_RUN: z.string().default('10'),
  ITEMIZED_MAX_PAGES: z.string().default('5'),
  ITEMIZED_REFRESH_HOURS: z.string().default('72'),
  ADMIN_PASSWORD: z.string().optional(),
  // Signs researcher tokens. Required in production; elsewhere a blank one is made up at each start.
  RESEARCHER_JWT_SECRET: z.string().default(''),
  // The key for /api/sync. Unset, or left at the example value, those routes answer 503.
  SYNC_API_KEY: z.string().trim().optional(),
  // Sign in with Google before Whitehall opens (specs/015-google-sign-in). Off until both are set: until then
  // /api/auth/google, /logout and /me answer 503 and write nothing. The client ID is public; there is no secret.
  ACCOUNTS_ENABLED: z.enum(['true', 'false']).default('false'),
  GOOGLE_CLIENT_ID: z.string().trim().optional(),
  // How long a sign-in lasts, from the moment of signing in.
  USER_SESSION_TTL_DAYS: z.string().regex(/^[1-9]\d*$/).default('30'),
  // `none` while web and api are on different sites (*.up.railway.app): a partitioned cookie. `lax` once they share a
  // domain, with AUTH_COOKIE_DOMAIN set to it.
  AUTH_COOKIE_SAME_SITE: z.enum(['none', 'lax']).default('none'),
  AUTH_COOKIE_DOMAIN: z.string().trim().optional(),
  // Google sign-in attempts per visitor IP per 15 minutes.
  AUTH_RATE_LIMIT_MAX: z.string().regex(/^[1-9]\d*$/).default('20'),
  FRONTEND_URL: z.string().url().optional(),
  ADMIN_URL: z.string().url().optional(),
  // Injected by Railway as bare hosts; used as CORS fallbacks when FRONTEND_URL/ADMIN_URL are unset.
  RAILWAY_SERVICE_FRONTEND_URL: z.string().trim().optional(),
  RAILWAY_SERVICE_ADMIN_DASHBOARD_URL: z.string().trim().optional(),
  FEATURE_ELECTION_DASHBOARD: z.enum(['true', 'false']).default('false'),
  RESULTS_PROVIDER_MOCK_ENABLED: z.enum(['true', 'false']).default('false'),
  // With NODE_ENV=production, mock and test-data results stay off unless this is true (made-up-data.ts). Test sites only.
  ALLOW_MADE_UP_RESULTS: z.enum(['true', 'false']).default('false'),
  RESULTS_PROVIDER_ENABLED_IDS: z.string().default(''),
  RESULTS_STALE_AFTER_SECONDS: z.string().regex(/^[1-9]\d*$/).default('300'),
  // Requests per visitor IP per 15 minutes on the public API. Visitors on one campus network or phone carrier share
  // an IP, and an open War Room tab makes about 60 requests in 15 minutes, so 600 ran out at about 10 people.
  PUBLIC_RATE_LIMIT_MAX: z.string().regex(/^[1-9]\d*$/).default('3000'),
  // Requests per visitor IP per minute for what is answered from memory: /api/v1, the Kalshi stream, live streams and
  // the War Room flags. An open War Room tab makes about 5 a minute, so 1,500 is about 300 tabs behind one address.
  CACHED_RATE_LIMIT_MAX: z.string().regex(/^[1-9]\d*$/).default('1500'),
  RESULTS_POLL_INTERVAL_SECONDS: z.string().regex(/^[1-9]\d*$/).default('30'),
  RESULTS_PARSER_VERSION: z.string().default('unconfigured'),
  // civicAPI results ingestion (docs/plans/civicapi-results.md). The loop runs only when enabled,
  // in the results-ingestor service, or inside api with RESULTS_INGESTOR_IN_PROCESS (one api replica only).
  RESULTS_INGESTOR_ENABLED: z.enum(['true', 'false']).default('false'),
  RESULTS_INGESTOR_IN_PROCESS: z.enum(['true', 'false']).default('false'),
  // Gzipped payloads, content-addressed. Mount a Railway Volume here in production.
  RESULTS_RAW_ARTIFACT_DIR: z.string().default('.local/raw-artifacts'),
  // civicAPI marks rehearsal numbers test_data. The ingestor holds them back, and the API hides any it
  // stored, unless this is true. Testing rehearsals only; never true in production.
  CIVICAPI_ACCEPT_TEST_DATA: z.enum(['true', 'false']).default('false'),
  // County detail for close races (tier A). false takes every race from the aggregates (the database-size brake).
  CIVICAPI_TIER_A_ENABLED: z.enum(['true', 'false']).default('true'),
  CIVICAPI_TIER_A_MAX: z.string().regex(/^\d+$/).default('60'),
  // Comma-separated races (PA-07,GA-SEN) to use instead of the Kalshi-based choice.
  CIVICAPI_TIER_A_RACES: z.string().default(''),
  // The Kalshi prices that choose tier A: the latest hour at or before this time, so every restart on
  // election night picks the same races (prices from the night itself drop races as markets settle).
  // Empty uses the latest hour stored.
  CIVICAPI_TIER_A_AS_OF: z.union([z.string().datetime({ offset: true }), z.literal('')]).default('2026-11-02T12:00:00Z'),
  CIVICAPI_DETAIL_MIN_INTERVAL_SECONDS: z.string().regex(/^[1-9]\d*$/).default('120'),
  CIVICAPI_DETAIL_REFRESH_SECONDS: z.string().regex(/^[1-9]\d*$/).default('600'),
  CIVICAPI_DETAIL_RPS: z.string().regex(/^\d+(\.\d+)?$/).default('1'),
  CIVICAPI_MAX_RPS: z.string().regex(/^\d+(\.\d+)?$/).default('2'),
  // Contact sent in the ingestor's User-Agent, so civicAPI can reach us about our traffic.
  CIVICAPI_CONTACT: z.string().trim().optional(),
  // Finals mode (#136, docs/plans/lock-2026-record.md): instead of the election-night loop, read every race's
  // detail document (counties included) every CIVICAPI_FINALS_INTERVAL_MINUTES, until CIVICAPI_FINALS_UNTIL.
  CIVICAPI_FINALS_MODE: z.enum(['true', 'false']).default('false'),
  CIVICAPI_FINALS_INTERVAL_MINUTES: z.string().regex(/^[1-9]\d*$/).default('360'),
  // States certify through December and some finish recounts and contests in January, after Congress meets on Jan 3.
  CIVICAPI_FINALS_UNTIL: z.union([z.string().datetime({ offset: true }), z.literal('')]).default('2027-01-31T00:00:00Z'),
  // Raw provider documents go to this S3-compatible bucket (Railway's db-backups bucket) instead of the container
  // disk, which has no volume. All five must be set; otherwise documents go to RESULTS_RAW_ARTIFACT_DIR.
  RESULTS_ARTIFACT_BUCKET: z.string().trim().optional(),
  RESULTS_ARTIFACT_BUCKET_ENDPOINT: z.string().trim().optional(),
  RESULTS_ARTIFACT_BUCKET_REGION: z.string().trim().optional(),
  RESULTS_ARTIFACT_BUCKET_ACCESS_KEY_ID: z.string().trim().optional(),
  RESULTS_ARTIFACT_BUCKET_SECRET_ACCESS_KEY: z.string().trim().optional(),
  // EIA weekly gasoline and diesel prices for the Cost of living tab (PLAN.md §4.8). Free key:
  // https://www.eia.gov/opendata/register.php. Without it the fuel sync is off and the tab says so.
  EIA_API_KEY: z.string().trim().optional(),
  EIA_API_BASE_URL: providerUrl('https://api.eia.gov/v2'),
  // GET /api/cost-of-living and the weekly EIA sync.
  COST_OF_LIVING_ENABLED: z.enum(['true', 'false']).default('true'),
  // GET /api/live-streams (the War Room's Live coverage panel). Admins can also hide it without a deploy.
  LIVE_STREAMS_ENABLED: z.enum(['true', 'false']).default('true'),
  // GET /api/early-vote: ballots requested, returned, and cast early by state and county, from civicAPI
  // (PLAN.md §4.1). Kept in memory; the national documents are read at most every EARLY_VOTE_REFRESH_SECONDS.
  EARLY_VOTE_ENABLED: z.enum(['true', 'false']).default('true'),
  // Whitehall's read APIs under /api/v1: past results, comparison, replay and scorecard (#137, #138).
  WHITEHALL_API_ENABLED: z.enum(['true', 'false']).default('true'),
  EARLY_VOTE_REFRESH_SECONDS: z.string().regex(/^[1-9]\d*$/).default('120'),
  // Requests per second to civicAPI for early vote, separate from the results ingestor's CIVICAPI_MAX_RPS.
  EARLY_VOTE_MAX_RPS: z.string().regex(/^\d+(\.\d+)?$/).default('4'),
  // Where /api/v1 results come from: published DB snapshots, or the in-memory fictional fixtures.
  RESULTS_READ_SOURCE: z.enum(['database', 'fixtures']).default('database'),

  // Ideology scoring (GovTrack-based) data sources — see src/services/ideology.service.ts
  // The Congress whose voting/cosponsorship record powers incumbent ideology scores.
  // The 119th Congress (2025-2027) is the one sitting during the 2026 midterm cycle.
  IDEOLOGY_CONGRESS: z.string().default('119'),
  // GovTrack publishes per-Congress sponsorship-analysis files (ideology + leadership
  // scores derived from cosponsorship networks) under this base path, as
  //   {BASE}/{congress}/sponsorshipanalysis_{h|s}.txt
  IDEOLOGY_GOVTRACK_BASE_URL: providerUrl('https://www.govtrack.us/data/analysis/by-congress'),
  // The unitedstates/congress-legislators crosswalk maps FEC candidate IDs to
  // GovTrack person IDs so we can join GovTrack scores onto our FEC-keyed candidates.
  IDEOLOGY_LEGISLATORS_URL: providerUrl(
    'https://raw.githubusercontent.com/unitedstates/congress-legislators/main/legislators-current.yaml'
  ),
});

/** One setting's text. Only the settings named above are read, one by one: nothing else in the environment is parsed or ends up in `env`. */
const setting = (name: string): string | undefined => process.env[name];
const names = Object.keys(envSchema.shape);
const parsed = envSchema.safeParse(Object.fromEntries(names.filter((name) => setting(name) !== undefined).map((name) => [name, setting(name)])));

if (!parsed.success) {
  const refused = new Set(parsed.error.issues.map((issue) => String(issue.path[0])));
  const problems = settingProblems(names, refused, (name) => Boolean(setting(name)));
  console.error(`❌ Invalid environment variables (backend/.env.example lists what each accepts):\n  ${problems.join('\n  ')}`);
  throw new Error('Invalid environment variables');
}

if (
  parsed.data.NODE_ENV === 'production' &&
  !usableResearcherSecret(parsed.data.RESEARCHER_JWT_SECRET)
) {
  throw new Error('RESEARCHER_JWT_SECRET must be explicitly set to at least 32 characters in production, and not to the example value');
}

const { warnings, ...deployed } = deployedMode(process.env, parsed.data.RESEARCHER_JWT_SECRET);
for (const warning of warnings) console.warn(`⚠️  ${warning}`);
for (const name of refusedMadeUpData({ ...parsed.data, ...deployed })) {
  console.error(`❌ ${name}=true is ignored in production: it shows made-up results. On a test site, set ALLOW_MADE_UP_RESULTS=true as well`);
  parsed.data[name] = 'false';
}

const researcherSecret = parsed.data.RESEARCHER_JWT_SECRET;
const useConfiguredSecret = deployed.NODE_ENV === 'production'
  ? usableResearcherSecret(researcherSecret)
  : researcherSecret && !isPlaceholder(researcherSecret);

export const env = {
  ...parsed.data,
  ...deployed,
  RESEARCHER_JWT_SECRET: useConfiguredSecret
    ? researcherSecret
    : randomBytes(32).toString('hex'),
  PORT: parseInt(parsed.data.PORT, 10),
  FEC_API_MAX_REQUESTS_PER_HOUR: parseInt(parsed.data.FEC_API_MAX_REQUESTS_PER_HOUR, 10),
  ITEMIZED_COMMITTEES_PER_RUN: parseInt(parsed.data.ITEMIZED_COMMITTEES_PER_RUN, 10),
  ITEMIZED_MAX_PAGES: parseInt(parsed.data.ITEMIZED_MAX_PAGES, 10),
  ITEMIZED_REFRESH_HOURS: parseInt(parsed.data.ITEMIZED_REFRESH_HOURS, 10),
  GEOCODIO_DAILY_LOOKUP_LIMIT: parseInt(parsed.data.GEOCODIO_DAILY_LOOKUP_LIMIT, 10),
  CENSUS_ACS_YEAR: parseInt(parsed.data.CENSUS_ACS_YEAR, 10),
  SCHEDULE_E_WINDOW_DAYS: parseInt(parsed.data.SCHEDULE_E_WINDOW_DAYS, 10),
  SCHEDULE_E_MAX_PAGES: parseInt(parsed.data.SCHEDULE_E_MAX_PAGES, 10),
  IDEOLOGY_CONGRESS: parseInt(parsed.data.IDEOLOGY_CONGRESS, 10),
  KALSHI_LIVE_ENABLED: parsed.data.KALSHI_LIVE_ENABLED === 'true',
  KALSHI_SNAPSHOTS_ENABLED: parsed.data.KALSHI_SNAPSHOTS_ENABLED === 'true',
  KALSHI_TRACKED_EVENTS: [...new Set(parsed.data.KALSHI_TRACKED_EVENTS.split(',')
    .map((ticker) => ticker.trim().toUpperCase())
    .filter(Boolean))],
  KALSHI_TICKS_ENABLED: parsed.data.KALSHI_TICKS_ENABLED === 'true',
  SIGNAL_ARCHIVE_ENABLED: parsed.data.SIGNAL_ARCHIVE_ENABLED === 'true',
  KALSHI_SETTLEMENTS_ENABLED: parsed.data.KALSHI_SETTLEMENTS_ENABLED === 'true',
  MARKET_HISTORY_ENABLED: parsed.data.MARKET_HISTORY_ENABLED === 'true',
  NEWS_ENABLED: parsed.data.NEWS_ENABLED === 'true',
  APIFY_PRICE_PER_1000_USD: parseFloat(parsed.data.APIFY_PRICE_PER_1000_USD),
  NEWS_RESULTS_PER_QUERY: parseInt(parsed.data.NEWS_RESULTS_PER_QUERY, 10),
  NEWS_DAILY_BUDGET_USD: parseFloat(parsed.data.NEWS_DAILY_BUDGET_USD),
  NEWS_TOTAL_BUDGET_USD: parseFloat(parsed.data.NEWS_TOTAL_BUDGET_USD),
  NEWS_AI_DAILY_BUDGET_USD: parseFloat(parsed.data.NEWS_AI_DAILY_BUDGET_USD),
  NEWS_AGENTS_ENABLED: parsed.data.NEWS_AGENTS_ENABLED === 'true',
  NEWS_SCHEDULER_IN_PROCESS: parsed.data.NEWS_SCHEDULER_IN_PROCESS === 'true',
  NEWS_2028_ENABLED: parsed.data.NEWS_2028_ENABLED === 'true',
  NEWS_2028_RESULTS_PER_QUERY: Math.min(parseInt(parsed.data.NEWS_2028_RESULTS_PER_QUERY, 10), 100),
  NEWS_2028_DAILY_BUDGET_USD: parseFloat(parsed.data.NEWS_2028_DAILY_BUDGET_USD),
  NEWS_2028_MONTHLY_BUDGET_USD: parseFloat(parsed.data.NEWS_2028_MONTHLY_BUDGET_USD),
  NEWS_2028_AI_ENABLED: parsed.data.NEWS_2028_AI_ENABLED === 'true',
  NEWS_2028_AI_DAILY_BUDGET_USD: parseFloat(parsed.data.NEWS_2028_AI_DAILY_BUDGET_USD),
  NEWS_TOP_STORIES_LIMIT: Math.min(parseInt(parsed.data.NEWS_TOP_STORIES_LIMIT, 10), 25),
  ECON_INDICATORS_ENABLED: parsed.data.ECON_INDICATORS_ENABLED === 'true',
  FRED_RESTRICTED_SERIES_ENABLED: parsed.data.FRED_RESTRICTED_SERIES_ENABLED === 'true',
  POLLS_DATABASE_URL: parsed.data.POLLS_DATABASE_URL || undefined,
  POLLS_ENABLED: parsed.data.POLLS_ENABLED === 'true',
  NATIONAL_POLLS_ENABLED: parsed.data.NATIONAL_POLLS_ENABLED === 'true',
  FEATURE_ELECTION_DASHBOARD: parsed.data.FEATURE_ELECTION_DASHBOARD === 'true',
  NOMINEES_ONLY: parsed.data.NOMINEES_ONLY === 'true',
  BALLOT_SYNC_ENABLED: parsed.data.BALLOT_SYNC_ENABLED === 'true',
  CIVICAPI_TIMEOUT_MS: parseInt(parsed.data.CIVICAPI_TIMEOUT_MS, 10),
  RESULTS_PROVIDER_MOCK_ENABLED: parsed.data.RESULTS_PROVIDER_MOCK_ENABLED === 'true',
  RESULTS_PROVIDER_ENABLED_IDS: parsed.data.RESULTS_PROVIDER_ENABLED_IDS.split(',')
    .map((providerId) => providerId.trim())
    .filter(Boolean),
  RESULTS_STALE_AFTER_SECONDS: parseInt(parsed.data.RESULTS_STALE_AFTER_SECONDS, 10),
  PUBLIC_RATE_LIMIT_MAX: parseInt(parsed.data.PUBLIC_RATE_LIMIT_MAX, 10),
  CACHED_RATE_LIMIT_MAX: parseInt(parsed.data.CACHED_RATE_LIMIT_MAX, 10),
  RESULTS_POLL_INTERVAL_SECONDS: parseInt(parsed.data.RESULTS_POLL_INTERVAL_SECONDS, 10),
  RESULTS_INGESTOR_ENABLED: parsed.data.RESULTS_INGESTOR_ENABLED === 'true',
  RESULTS_INGESTOR_IN_PROCESS: parsed.data.RESULTS_INGESTOR_IN_PROCESS === 'true',
  CIVICAPI_ACCEPT_TEST_DATA: parsed.data.CIVICAPI_ACCEPT_TEST_DATA === 'true',
  CIVICAPI_TIER_A_ENABLED: parsed.data.CIVICAPI_TIER_A_ENABLED === 'true',
  CIVICAPI_TIER_A_MAX: parseInt(parsed.data.CIVICAPI_TIER_A_MAX, 10),
  CIVICAPI_TIER_A_RACES: parsed.data.CIVICAPI_TIER_A_RACES.split(',').map((race) => race.trim()).filter(Boolean),
  CIVICAPI_TIER_A_AS_OF: parsed.data.CIVICAPI_TIER_A_AS_OF ? new Date(parsed.data.CIVICAPI_TIER_A_AS_OF) : null,
  CIVICAPI_DETAIL_MIN_INTERVAL_SECONDS: parseInt(parsed.data.CIVICAPI_DETAIL_MIN_INTERVAL_SECONDS, 10),
  CIVICAPI_DETAIL_REFRESH_SECONDS: parseInt(parsed.data.CIVICAPI_DETAIL_REFRESH_SECONDS, 10),
  CIVICAPI_DETAIL_RPS: parseFloat(parsed.data.CIVICAPI_DETAIL_RPS),
  CIVICAPI_MAX_RPS: parseFloat(parsed.data.CIVICAPI_MAX_RPS),
  CIVICAPI_FINALS_MODE: parsed.data.CIVICAPI_FINALS_MODE === 'true',
  CIVICAPI_FINALS_INTERVAL_MINUTES: parseInt(parsed.data.CIVICAPI_FINALS_INTERVAL_MINUTES, 10),
  CIVICAPI_FINALS_UNTIL: parsed.data.CIVICAPI_FINALS_UNTIL ? new Date(parsed.data.CIVICAPI_FINALS_UNTIL) : null,
  LIVE_STREAMS_ENABLED: parsed.data.LIVE_STREAMS_ENABLED === 'true',
  COST_OF_LIVING_ENABLED: parsed.data.COST_OF_LIVING_ENABLED === 'true',
  EARLY_VOTE_ENABLED: parsed.data.EARLY_VOTE_ENABLED === 'true',
  WHITEHALL_API_ENABLED: parsed.data.WHITEHALL_API_ENABLED === 'true',
  EARLY_VOTE_REFRESH_SECONDS: parseInt(parsed.data.EARLY_VOTE_REFRESH_SECONDS, 10),
  EARLY_VOTE_MAX_RPS: parseFloat(parsed.data.EARLY_VOTE_MAX_RPS),
  ACCOUNTS_ENABLED: parsed.data.ACCOUNTS_ENABLED === 'true',
  GOOGLE_CLIENT_ID: parsed.data.GOOGLE_CLIENT_ID || undefined,
  AUTH_COOKIE_DOMAIN: parsed.data.AUTH_COOKIE_DOMAIN || undefined,
  USER_SESSION_TTL_DAYS: parseInt(parsed.data.USER_SESSION_TTL_DAYS, 10),
  AUTH_RATE_LIMIT_MAX: parseInt(parsed.data.AUTH_RATE_LIMIT_MAX, 10),
};

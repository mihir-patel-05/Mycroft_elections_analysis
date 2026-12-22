/**
 * Build-time feature flags. Vite inlines these, so changing one needs a rebuild.
 * A new VITE_* name also needs an `ARG` line in CODE/Dockerfile, or the Railway
 * value never reaches the build; `npm run check:build-args` catches a missing one.
 */
const flag = (value: string | undefined) => value === "true";

/** On by default; set VITE_FEATURE_NEW_FRONTEND=false at build time to roll back to the legacy frontend. */
export const newFrontendEnabled = import.meta.env.VITE_FEATURE_NEW_FRONTEND !== "false";
export const electionDashboardEnabled = flag(import.meta.env.VITE_FEATURE_ELECTION_DASHBOARD);
export const mockResultsProviderEnabled = flag(import.meta.env.VITE_RESULTS_PROVIDER_MOCK_ENABLED);
/** Demographics tab on the monitor. On unless set to "false"; it shows a notice until the ACS sync has run. */
export const demographicsEnabled = import.meta.env.VITE_FEATURE_DEMOGRAPHICS !== "false";
/** Hourly Kalshi price sparklines on race cards and the markets panel. On unless set to "false". */
export const marketHistoryEnabled = import.meta.env.VITE_FEATURE_MARKET_HISTORY !== "false";
/** Biggest movers card (Kalshi price changes over 24 hours or 7 days). On unless set to "false". */
export const moversEnabled = import.meta.env.VITE_FEATURE_MOVERS !== "false";
/** FRED economic indicators strip under the chamber-control odds. On unless set to "false"; hidden until the backend's FRED sync has run. */
export const economyEnabled = import.meta.env.VITE_FEATURE_ECONOMY !== "false";
/** Past results map mode (MIT Election Lab returns). On unless set to "false". */
export const pastResultsEnabled = import.meta.env.VITE_FEATURE_PAST_RESULTS !== "false";
/** Electoral college and county simulator at /simulator. On unless set to "false"; it runs on the Past results files, so it needs that flag too. */
export const simulatorEnabled = pastResultsEnabled && import.meta.env.VITE_FEATURE_SIMULATOR !== "false";
/** Market odds map mode (each Senate state or House district coloured by its Kalshi market). On unless set to "false". */
export const oddsMapEnabled = import.meta.env.VITE_FEATURE_ODDS_MAP !== "false";
/** Polls and polling averages (VoteHub) on race pages and the monitor's Polls tab. On unless set to "false"; shows a notice until the backend's polls database is connected and synced. */
export const pollsEnabled = import.meta.env.VITE_FEATURE_POLLS !== "false";
/** National environment card in the midterm simulator: presidential approval, the generic ballot, and the swings they imply (VoteHub). On unless set to "false"; needs no polls database. */
export const nationalPollsEnabled = import.meta.env.VITE_FEATURE_NATIONAL_POLLS !== "false";
/** Top political stories of the past 24 hours: the /news page and the monitor's Top stories card. Off unless set to "true"; needs NEWS_ENABLED on the backend. */
export const newsEnabled = flag(import.meta.env.VITE_FEATURE_NEWS);
/**
 * Whitehall, the election analysis app: the home page, its tabs, and the redirects from the old /war-room addresses,
 * with the monitor moved to /monitor. Off unless set to "true", unlike the flags above, so a build without it is the
 * old site and never downloads Whitehall's code. See specs/003-whitehall-shell/.
 */
export const warRoomEnabled = import.meta.env.VITE_FEATURE_WAR_ROOM === "true";
/**
 * Live election results (civicAPI through /api/v1) in Whitehall: the result, Election night, the map's Results
 * lens, and each race page. On unless set to "false"; until the backend serves a results source the screens say so.
 */
export const liveResultsEnabled = import.meta.env.VITE_RESULTS_LIVE_ENABLED !== "false";
/** The Live coverage panel (network YouTube streams, click to load). On unless set to "false"; admins can also hide it. */
export const liveStreamsEnabled = import.meta.env.VITE_FEATURE_LIVE_STREAMS !== "false";
/** The map's Cost of living tab (EIA gasoline and diesel prices by state). On unless set to "false"; says so until the EIA sync has run. */
export const costOfLivingEnabled = import.meta.env.VITE_FEATURE_COST_OF_LIVING !== "false";
/** The early vote tracker at /early-vote (civicAPI, by state and county) and the map's Early vote tab. On unless set to "false"; needs EARLY_VOTE_ENABLED on the backend. */
export const earlyVoteEnabled = import.meta.env.VITE_FEATURE_EARLY_VOTE !== "false";
/** The 2028 view in Whitehall: the hub, the user's own map, the primaries, and the pages that wait for the forecast. On unless set to "false". See docs/plans/phase-2c-implementation.md. */
export const view2028Enabled = import.meta.env.VITE_FEATURE_2028 !== "false";
/** The 2028 view's News tab: articles about the presidential race. On unless set to "false", with the 2028 view; says "Pending connection" until the backend has NEWS_2028_ENABLED and its Apify settings. See specs/021-2028-news/. */
export const news2028Enabled = view2028Enabled && import.meta.env.VITE_FEATURE_2028_NEWS !== "false";

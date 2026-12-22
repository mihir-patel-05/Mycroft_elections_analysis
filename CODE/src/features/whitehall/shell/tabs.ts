import { news2028Enabled, newsEnabled, simulatorEnabled, view2028Enabled } from "@/lib/featureFlags";
import { PATHS } from "../paths";

export interface Tab {
  label: string;
  to: string;
  /** The address every page of this tab starts with, when it is not `to`. */
  under?: string;
  /** Only `to` itself belongs to this tab, because other tabs' addresses start with it. */
  exact?: boolean;
}

/** The two halves of the app (Phase_2C.md 4.0). The address says which one is open. */
export type View = "history" | "2028";
export const VIEW_NAMES: Record<View, string> = { history: "Historical election analysis", "2028": "2028 forecast" };
export const VIEW_HOME: Record<View, string> = { history: PATHS.home, "2028": PATHS.hub2028 };

export const viewOf = (pathname: string): View => (pathname === PATHS.hub2028 || pathname.startsWith(`${PATHS.hub2028}/`) ? "2028" : "history");

/** The historical view's tab strip, in order. */
export const TABS: Tab[] = [
  { label: "The result", to: PATHS.home },
  { label: "Replay", to: PATHS.replay },
  { label: "Compare", to: PATHS.compare },
  { label: "Places", to: PATHS.places },
  { label: "Map", to: PATHS.map },
  { label: "Races", to: PATHS.races },
  { label: "Scorecard", to: PATHS.scorecard },
  { label: "Signals", to: PATHS.signals },
  { label: "Election night", to: PATHS.night },
  ...(newsEnabled ? [{ label: "News", to: PATHS.news }] : []),
  ...(simulatorEnabled ? [{ label: "Simulator", to: PATHS.simulator, under: PATHS.simulatorElectoral }] : []),
];

/** The 2028 view's tab strip, in order. Empty with VITE_FEATURE_2028 off, when none of these addresses exist. */
export const TABS_2028: Tab[] = view2028Enabled ? [
  { label: "2028 hub", to: PATHS.hub2028, exact: true },
  { label: "Your map", to: PATHS.yourMap },
  { label: "Primaries", to: PATHS.primaries },
  ...(news2028Enabled ? [{ label: "News", to: PATHS.news2028 }] : []),
  { label: "Forecast", to: PATHS.forecast },
  { label: "Scenarios", to: PATHS.scenarios },
  { label: "Paths to 270", to: PATHS.pathsTo270 },
  { label: "Signal board", to: PATHS.signalBoard },
  { label: "Track record", to: PATHS.trackRecord },
  { label: "Election night", to: PATHS.night2028 },
] : [];

export const tabsOf = (view: View) => (view === "2028" ? TABS_2028 : TABS);
/** Every screen in both views, the open view's first, so the find box puts the nearer of two "Election night" screens on top. */
export const allTabs = (view: View) => (view === "2028" ? [...TABS_2028, ...TABS] : [...TABS, ...TABS_2028]);

/** Whether `pathname` is one of this tab's pages. */
export function isCurrentTab(tab: Tab, pathname: string) {
  const base = tab.under ?? tab.to;
  if (tab.exact) return pathname === base || pathname === `${base}/`;
  return base === "/" ? pathname === "/" : pathname === base || pathname.startsWith(`${base}/`);
}

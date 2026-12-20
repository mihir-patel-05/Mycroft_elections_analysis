import { newsEnabled, simulatorEnabled } from "@/lib/featureFlags";
import { PATHS } from "../paths";

export interface Tab {
  label: string;
  to: string;
  /** The address every page of this tab starts with, when it is not `to`. */
  under?: string;
}

/** The tab strip, in order. */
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

/** Whether `pathname` is one of this tab's pages. */
export function isCurrentTab(tab: Tab, pathname: string) {
  const base = tab.under ?? tab.to;
  return base === "/" ? pathname === "/" : pathname === base || pathname.startsWith(`${base}/`);
}

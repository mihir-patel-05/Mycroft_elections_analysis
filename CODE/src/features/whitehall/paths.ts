import type { ElectionId, Geography, PlaceId, RaceCode } from "./api/types";

/**
 * Whitehall's addresses. Screens link with these and never spell a path out, so a screen can move in one place.
 * The old /war-room/... addresses redirect here (shell/redirects.ts).
 */
export const PATHS = {
  home: "/",
  map: "/map",
  replay: "/replay",
  compare: "/compare",
  places: "/places",
  scorecard: "/scorecard",
  races: "/races",
  signals: "/signals",
  night: "/night",
  wall: "/night/wall",
  news: "/news",
  simulator: "/simulator/midterms",
  simulatorElectoral: "/simulator",
  // The 2028 view (docs/plans/phase-2c-contracts.md).
  hub2028: "/2028",
  yourMap: "/2028/map",
  primaries: "/2028/primaries",
  news2028: "/2028/news",
  forecast: "/2028/forecast",
  scenarios: "/2028/scenarios",
  pathsTo270: "/2028/paths",
  signalBoard: "/2028/signals",
  trackRecord: "/2028/track-record",
  night2028: "/2028/night",
} as const;

const query = (params: Record<string, string | number | null | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== null && value !== undefined && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const racePath = (code: RaceCode) => `${PATHS.races}/${code}`;
export const placePath = (id: PlaceId) => `${PATHS.places}/${id}`;
/** The 2028 news, for one person on the presidential field's list. */
export const personNewsPath = (person: string) => `${PATHS.news2028}${query({ person })}`;
/** `at` is epoch seconds: a link to one moment of the night, and optionally to one race at that moment. */
export const replayPath = (at?: number | null, race?: RaceCode | null) => `${PATHS.replay}${query({ at, race })}`;
export const comparePath = (params: { from?: ElectionId; to?: ElectionId; geo?: Geography; state?: string | null; place?: PlaceId | null } = {}) =>
  `${PATHS.compare}${query(params)}`;

export type PlaceKind = Geography;
/** What a place id names, or null when it is not one. At-large seats are "AK-00". */
export function placeKind(id: PlaceId): PlaceKind | null {
  if (/^[A-Z]{2}$/.test(id)) return "state";
  if (/^[A-Z]{2}-\d{2}$/.test(id)) return "district";
  if (/^\d{5}$/.test(id)) return "county";
  return null;
}

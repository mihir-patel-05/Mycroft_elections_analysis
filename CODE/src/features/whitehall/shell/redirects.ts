import { PATHS, racePath } from "../paths";
import { EARLY_VOTE_PATH } from "./paths";

/** Where each War Room screen went. Saved links and shared posts use the old addresses. */
const MOVED = new Map<string, string>(Object.entries({
  "": PATHS.home,
  map: PATHS.map,
  race: PATHS.races,
  signals: PATHS.signals,
  night: PATHS.night,
  wall: PATHS.wall,
  news: PATHS.news,
  sim: PATHS.simulator,
  "sim/ec": PATHS.simulatorElectoral,
  "early-vote": EARLY_VOTE_PATH,
}));

/** The new address of an old `/war-room/...` path. One that never existed goes home. The caller keeps the query and hash. */
export function warRoomRedirect(pathname: string): string {
  const rest = pathname.replace(/^\/war-room(?=\/|$)/, "").split("/").filter(Boolean);
  if (rest.length === 2 && rest[0] === "race") return racePath(rest[1]);
  return MOVED.get(rest.join("/")) ?? PATHS.home;
}

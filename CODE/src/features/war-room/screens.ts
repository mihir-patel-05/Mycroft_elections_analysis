import { PATHS } from "@/features/whitehall/paths";
import { EARLY_VOTE_PATH } from "@/features/whitehall/shell/paths";

/** Where the screens that came from the War Room link to each other, by the names they already use. */
export const MAP_SCREEN = PATHS.map;
export const NEWS_SCREEN = PATHS.news;
export const EARLY_VOTE_SCREEN = EARLY_VOTE_PATH;
export const SIM_PATHS = { midterms: PATHS.simulator, electoral: PATHS.simulatorElectoral };

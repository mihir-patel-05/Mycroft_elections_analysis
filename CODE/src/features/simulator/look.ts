import type { ElectionMapProps } from "@/features/election-monitor/map/ElectionMap";
import { BIN_COLORS } from "@/features/election-monitor/pastResults";

/** How the simulator's map is painted: a colour per bin (the Past results bins and "tossup"), and the map's own lines. */
export interface SimLook extends Pick<ElectionMapProps, "theme" | "onMap"> {
  colors: Record<string, string>;
}

/** The older site's palette, for the simulator's own pages there. */
export const SITE_LOOK: SimLook = { colors: BIN_COLORS };

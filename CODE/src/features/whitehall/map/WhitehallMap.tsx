import { Pane } from "../ui/parts";
import type { WhitehallMapProps } from "./types";

/** Holds the map's place on every screen until the F-17 map is merged. */
export function WhitehallMap({ height = 460 }: WhitehallMapProps) {
  return (
    <Pane title="Map">
      <div className="nodata" style={{ minHeight: height }}>The map is not built yet.</div>
    </Pane>
  );
}

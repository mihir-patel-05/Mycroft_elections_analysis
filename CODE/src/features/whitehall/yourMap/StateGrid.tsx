import { useMemo } from "react";
import { textOn } from "../map/paint";
import { readTokens, useTheme } from "../theme";
import { type Brush, look } from "./brushes";
import { type Mode, UNITS, type YourMap } from "./picks";
import { brushOf, NOT_FILLED, unitLabel } from "./yourMapLayer";

/** Every state as a button: the map without a mouse, and the only way to call Maine's and Nebraska's districts. */
export function StateGrid({ map, mode, brushes, last, onPaint }: { map: YourMap; mode: Mode; brushes: Brush[]; last: string | null; onPaint: (unit: string) => void }) {
  const theme = useTheme();
  // The text colour that reads on each fill. Read again when the theme changes the fills.
  const text = useMemo(() => {
    const fills = [...new Set(brushes.map((brush) => brush.style.fill))];
    const colors = typeof document === "undefined" ? null : readTokens(fills);
    return new Map(fills.map((fill) => [fill, theme && colors?.[fill] ? textOn(colors[fill]) : undefined]));
  }, [brushes, theme]);
  return (
    <div className="ym-grid" role="group" aria-label="States">
      {UNITS[mode].map((unit) => {
        const brush = brushOf(map, mode, unit, brushes);
        const label = unitLabel(map, mode, unit, brushes);
        const { className, style } = look(brush?.style ?? NOT_FILLED, brush?.round);
        return (
          <button key={unit} type="button" className={`ym-cell ${className}${unit === last ? " last" : ""}`} aria-label={label} title={label} onClick={() => onPaint(unit)}
            style={{ ...style, color: brush?.style.pattern === "solid" ? text.get(brush.style.fill) : undefined }}>
            <b>{unit}</b>
            <span>{brush?.tag ?? "–"}</span>
          </button>
        );
      })}
    </div>
  );
}

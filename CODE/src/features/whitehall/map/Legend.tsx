import { PartyMark } from "../ui/parts";
import type { LegendItem, PlaceStyle } from "./types";

/** A map fill in CSS: the same stripes, dashes and edges the canvas draws. */
function Swatch({ style: { fill, pattern, outline }, round = false }: { style: PlaceStyle; round?: boolean }) {
  return <i className={`mp-sw ${pattern}${outline ? ` ${outline}` : ""}${round ? " round" : ""}`} style={{ "--fill": `var(--${fill})` } as React.CSSProperties} />;
}

export function Legend({ items }: { items: LegendItem[] }) {
  return (
    <div className="legend">
      {items.some((item) => item.and) ? (
        <span><PartyMark party="D" />Democratic <PartyMark party="R" />Republican</span>
      ) : null}
      {items.map((item) => (
        <span key={item.label}>
          <Swatch style={item.style} />
          {item.and ? <Swatch style={item.and} round /> : null}
          {item.label}
        </span>
      ))}
    </div>
  );
}

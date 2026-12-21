import type { Brush } from "./brushes";
import { Swatch } from "./Swatch";

/** Pick what the next state is painted with. `null` is the eraser. */
export function BrushPanel({ brushes, brush, onBrush }: { brushes: Brush[]; brush: string | null; onBrush: (brush: string | null) => void }) {
  return (
    <div className={`ym-brushes${brushes.length > 6 ? " many" : ""}`} role="group" aria-label="Paint states with">
      {brushes.map((item) => (
        <button key={item.id} type="button" className="btn" aria-pressed={brush === item.id} onClick={() => onBrush(item.id)}>
          <Swatch brush={item} />
          <span>{item.label}{item.note ? <> <span className="small">{item.note}</span></> : null}</span>
        </button>
      ))}
      <button type="button" className="btn" aria-pressed={brush === null} onClick={() => onBrush(null)}>
        <span className="ym-sw missing" aria-hidden="true" />
        <span>Eraser <span className="small">clear a state</span></span>
      </button>
    </div>
  );
}

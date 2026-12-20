import { memo, useId, useMemo, useState, type PointerEvent } from "react";
import type { Epoch } from "../api/types";
import { dateTimeEt } from "../format";
import { ticksOf, type Axis } from "./axis";
import { CHART_WIDTH } from "./chartPaths";

export interface ChartLine {
  key: string;
  path: string;
  /** Classes from replay.css: a party's colour, plus "rp-second" for the second candidate of the same party. */
  className: string;
}

const percent = (value: number) => `${(value * 100).toFixed(3)}%`;

/**
 * One chart on the replay's time axis: dark up to the moment, pale after it. Each line is drawn once and the dark
 * copy is clipped at the moment, so playing moves one rectangle. Gaps are hatched. Clicking goes to that time; the
 * slider does the same from the keyboard.
 */
export const Chart = memo(function Chart({ axis, at, height, lines, gaps, grid = [], calls = [], label, readout, onPosition, dots = false }: {
  axis: Axis;
  at: Epoch;
  height: number;
  lines: ChartLine[];
  gaps: Array<[Epoch, Epoch]>;
  /** Horizontal lines, with y in pixels. */
  grid?: Array<{ y: number; label: string; strong?: boolean }>;
  calls?: Epoch[];
  /** What the chart shows, in words, including the value at the moment. */
  label: string;
  /** The values at a time, for the pointer. */
  readout?: (at: Epoch) => string[];
  onPosition?: (position: number) => void;
  dots?: boolean;
}) {
  const clip = useId();
  const [pointer, setPointer] = useState<number | null>(null);
  const now = axis.x(at);
  const place = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
  };
  const drawn = lines.map((line) => <path key={line.key} d={line.path} className={`${line.className}${dots ? " rp-dot" : ""}`} />);
  return (
    <div className="rp-chart" style={{ height }} onPointerMove={(event) => setPointer(place(event))} onPointerLeave={() => setPointer(null)} onClick={(event) => onPosition?.(place(event as unknown as PointerEvent<HTMLDivElement>))}>
      {gaps.map(([from, to]) => <span key={from} className="rp-gap hatch-bg" style={{ left: percent(axis.x(from)), width: percent(axis.x(to) - axis.x(from)) }} />)}
      <svg viewBox={`0 0 ${CHART_WIDTH} ${height}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <clipPath id={clip}><rect x="-10" y="0" width={now * CHART_WIDTH + 10} height={height} /></clipPath>
        {grid.map((line) => <path key={line.label} d={`M0 ${line.y}H${CHART_WIDTH}`} className={line.strong ? "rp-axis" : "rp-grid"} />)}
        <g className="rp-later">{drawn}</g>
        <g clipPath={`url(#${clip})`}>{drawn}</g>
      </svg>
      {grid.map((line) => <span key={line.label} className={`rp-gridlabel num ${line.y > height * 0.8 ? "rp-above" : ""}`} aria-hidden="true" style={{ top: line.y }}>{line.label}</span>)}
      {axis.breakX !== null ? <span className="rp-turn" style={{ left: percent(axis.breakX) }} /> : null}
      {calls.map((call) => <span key={call} className={`rp-call ${call > at ? "rp-later" : ""}`} style={{ left: percent(axis.x(call)) }} />)}
      <span className="rp-now" style={{ left: percent(now) }} />
      {pointer !== null && readout ? (
        <div className="rp-tip" aria-hidden="true" style={pointer > 0.5 ? { right: percent(1 - pointer) } : { left: percent(pointer) }}>
          <strong className="num">{dateTimeEt(axis.time(pointer))}</strong>
          {readout(axis.time(pointer)).map((line) => <div key={line}>{line}</div>)}
        </div>
      ) : null}
    </div>
  );
});

/** The hours and days under a chart or the scrubber. */
export function ChartTimes({ axis, frames, narrow = false }: { axis: Axis; frames: Epoch[]; narrow?: boolean }) {
  const ticks = useMemo(() => ticksOf(axis, frames, narrow), [axis, frames, narrow]);
  return (
    <div className="rp-ticks" aria-hidden="true">
      {ticks.map((tick, position) => (
        <span key={tick.x} className={`num ${position % 2 && !narrow ? "rp-odd" : ""}`} style={{ left: percent(tick.x), transform: `translateX(${tick.x < 0.06 ? "0" : tick.x > 0.97 ? "-100%" : "-50%"})` }}>{tick.label}</span>
      ))}
    </div>
  );
}

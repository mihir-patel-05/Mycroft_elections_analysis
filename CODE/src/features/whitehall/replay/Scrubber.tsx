import { memo, useMemo, type ChangeEvent } from "react";
import { dateTimeEt } from "../format";
import { callBars, frameNear, gapBars, type Axis } from "./axis";
import { ChartTimes } from "./Chart";
import type { ReplayIndex } from "./engine";

/** The slider counts in thousandths of its width, so the thumb sits where the charts put the same time. */
const RANGE = 10_000;

/** The calls, gaps and times under the slider. They never change, so they are drawn once. */
const Marks = memo(function Marks({ index, axis }: { index: ReplayIndex; axis: Axis }) {
  const calls = useMemo(() => callBars(index, axis), [index, axis]);
  const gaps = useMemo(() => gapBars(index, axis), [index, axis]);
  const percent = (value: number) => `${(value * 100).toFixed(3)}%`;
  return (
    <div className="rp-marks" aria-hidden="true">
      <div className="rp-lane">
        {gaps.map((gap) => <span key={gap.x} className="rp-gap hatch-bg" style={{ left: percent(gap.x), width: percent(gap.width), height: `${Math.max(30, gap.size * 100)}%` }} />)}
        <svg viewBox="0 0 1000 16" preserveAspectRatio="none">
          <path d={calls.map((bar) => `M${(bar.x * 1000).toFixed(2)} 16v${-(4 + 12 * Math.sqrt(bar.size))}`).join("")} />
        </svg>
        {axis.breakX !== null ? <span className="rp-turn" style={{ left: percent(axis.breakX) }} /> : null}
      </div>
      <ChartTimes axis={axis} frames={index.night.frames} />
    </div>
  );
});

export function Scrubber({ index, axis, frame, onSeek }: { index: ReplayIndex; axis: Axis; frame: number; onSeek: (frame: number) => void }) {
  const { frames } = index.night;
  const value = Math.round(axis.x(frames[frame]) * RANGE);
  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const wanted = Number(event.target.value);
    const near = frameNear(axis, frames, wanted / RANGE);
    // A screen reader's swipe moves the slider by less than one frame. Take it as one step that way.
    onSeek(near === frame && wanted !== value ? frame + Math.sign(wanted - value) : near);
  };
  return (
    <div className="rp-scrub">
      <input className="scrub" type="range" min={0} max={RANGE} step={1} value={value} onChange={change}
        data-replay-scrubber="" aria-label="Moment shown" aria-valuetext={dateTimeEt(frames[frame])} />
      <Marks index={index} axis={axis} />
    </div>
  );
}

import type { Epoch } from "../api/types";
import { frameShowing, lastAtOrBefore, type ReplayIndex } from "./engine";

/**
 * One scale from time to position, shared by the scrubber and every chart so a moment lines up everywhere. Nearly
 * all of the story is in the first twelve hours and the record runs for weeks, so the night gets most of the width
 * and the hourly steps after it share the rest. The screen marks where the scale changes.
 */
const NIGHT_WIDTH = 0.76;
/** Steps at least this far apart belong to the days after. */
const LONG_STEP = 1800;

export interface Axis {
  /** Position from 0 to 1. Times outside the record sit at the ends. */
  x: (at: Epoch) => number;
  /** The time at a position. */
  time: (position: number) => Epoch;
  /** The last frame of the night, where the scale changes. Null when the steps never change. */
  breakFrame: number | null;
  breakX: number | null;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function buildAxis(frames: Epoch[]): Axis {
  const start = frames[0];
  const end = frames[frames.length - 1];
  const long = frames.findIndex((at, index) => index > 0 && at - frames[index - 1] >= LONG_STEP);
  if (long <= 1) {
    const span = end - start || 1;
    return { x: (at) => clamp((at - start) / span), time: (position) => start + clamp(position) * span, breakFrame: null, breakX: null };
  }
  const turn = frames[long - 1];
  const night = turn - start;
  const after = end - turn;
  return {
    x: (at) => clamp(at <= turn ? ((at - start) / night) * NIGHT_WIDTH : NIGHT_WIDTH + ((at - turn) / after) * (1 - NIGHT_WIDTH)),
    time: (position) => (position <= NIGHT_WIDTH ? start + (Math.max(0, position) / NIGHT_WIDTH) * night : turn + ((Math.min(1, position) - NIGHT_WIDTH) / (1 - NIGHT_WIDTH)) * after),
    breakFrame: long - 1,
    breakX: NIGHT_WIDTH,
  };
}

/** The frame nearest a position, for a click or a drag. */
export function frameNear(axis: Axis, frames: Epoch[], position: number): number {
  const at = axis.time(position);
  const before = Math.max(0, lastAtOrBefore(frames, at));
  const after = Math.min(frames.length - 1, before + 1);
  return frames[after] - at < at - frames[before] ? after : before;
}

export interface Tick { x: number; label: string }
const HOUR = 3600;
const DAY = 24 * HOUR;
/** The record starts after the clocks went back on Nov 1, so Eastern time is always UTC-5. */
const ET_OFFSET = 5 * HOUR;

/** Every second hour of the night, then days, spread out enough to read. `narrow` keeps only a few of each. */
export function ticksOf(axis: Axis, frames: Epoch[], narrow = false): Tick[] {
  const start = frames[0];
  const end = frames[frames.length - 1];
  const turn = axis.breakFrame === null ? end : frames[axis.breakFrame];
  const step = (narrow ? 6 : 2) * HOUR;
  const ticks: Tick[] = [];
  for (let at = Math.ceil((start - ET_OFFSET) / step) * step + ET_OFFSET; at <= turn; at += step) {
    const hour = ((at - ET_OFFSET) / HOUR) % 24;
    ticks.push({ x: axis.x(at), label: `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}` });
  }
  if (axis.breakFrame !== null) {
    const days = Math.max(1, Math.ceil((end - turn) / DAY / (narrow ? 1 : 3)));
    for (let at = Math.ceil((turn - ET_OFFSET) / DAY) * DAY + ET_OFFSET + (days - 1) * DAY; at <= end; at += days * DAY) {
      ticks.push({ x: axis.x(at), label: new Date(at * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }) });
    }
  }
  return ticks;
}

/* ---------------------------------------- Moving through the frames ---------------------------------------- */

/** The next frame while playing, or null at the end. After the night it skips the hours when nothing changed. */
export function playNext(index: ReplayIndex, axis: Axis, frame: number): number | null {
  const last = index.night.frames.length - 1;
  if (frame >= last) return null;
  let next = frame + 1;
  if (axis.breakFrame !== null) while (next > axis.breakFrame && next < last && !index.activeFrames[next]) next++;
  return next;
}

/** The next or previous frame with a call, or null when there is none that way. */
export function callFrame(index: ReplayIndex, frame: number, direction: 1 | -1): number | null {
  const { callFrames } = index;
  const position = direction === 1 ? lastAtOrBefore(callFrames, frame) + 1 : lastAtOrBefore(callFrames, frame - 1);
  return callFrames[position] ?? null;
}

/** The frame a link's `at` points to: the newest one at or before it, or the nearest end. */
export const frameOf = (frames: Epoch[], at: Epoch) => Math.max(0, lastAtOrBefore(frames, at));

/* ---------------------------------------- What the scrubber marks ---------------------------------------- */

export interface Bar { x: number; width: number; size: number }

/** One bar per frame with calls; `size` is the number called or withdrawn, as a share of the busiest frame. */
export function callBars(index: ReplayIndex, axis: Axis): Bar[] {
  const { frames } = index.night;
  const counts = new Map<number, number>();
  for (const entry of index.log) {
    const frame = frameShowing(frames, entry.at);
    counts.set(frame, (counts.get(frame) ?? 0) + 1);
  }
  const most = Math.max(1, ...counts.values());
  return [...counts].map(([frame, count]) => ({ x: axis.x(frames[frame]), width: 0, size: count / most }));
}

/** Stretches where races had no snapshot; `size` is the share of all races. Never smoothed over. */
export function gapBars(index: ReplayIndex, axis: Axis): Bar[] {
  const changes = new Map<Epoch, number>();
  for (const { gaps } of index.night.contests) for (const [from, to] of gaps) {
    changes.set(from, (changes.get(from) ?? 0) + 1);
    changes.set(to, (changes.get(to) ?? 0) - 1);
  }
  const bars: Bar[] = [];
  let open = 0;
  const times = [...changes.keys()].sort((a, b) => a - b);
  times.forEach((at, position) => {
    open += changes.get(at)!;
    if (open > 0 && position < times.length - 1) bars.push({ x: axis.x(at), width: axis.x(times[position + 1]) - axis.x(at), size: open / index.night.contests.length });
  });
  return bars;
}

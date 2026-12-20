/**
 * The replay's rules, with no database: which moments the scrubber stops on, which count each one shows, where the
 * record has gaps, and when a count passed a share of its final total. The reasons are in specs/002-replay-api/spec.md.
 *
 * Times are epoch seconds.
 */
import type { GapRange, MilestoneValue, PartyCode } from './contracts.js';

const MINUTE = 60;
const HOUR = 3600;
/** 6:00 PM ET on Nov 3, 2026: the first polls close. */
export const NIGHT_START = Date.UTC(2026, 10, 3, 23) / 1000;
/** 6:00 AM ET on Nov 4: frames go from 5 to 30 minutes apart. */
const NIGHT_OVER = NIGHT_START + 12 * HOUR;
/** 6:00 AM ET on Nov 6: frames go to hourly. */
const FIRST_DAYS_OVER = NIGHT_OVER + 48 * HOUR;

/** Seconds between frames at a moment. */
export const stepAt = (at: number) => (at < NIGHT_OVER ? 5 * MINUTE : at < FIRST_DAYS_OVER ? 30 * MINUTE : HOUR);

/** Every moment the scrubber stops on: the grid up to the last call, the last call, and the last change if it came later. */
export function buildFrames(lastCall: number, lastChange: number): number[] {
  const frames: number[] = [];
  for (let at = NIGHT_START; at < lastCall; at += stepAt(at)) frames.push(at);
  if (lastCall >= NIGHT_START) frames.push(lastCall);
  if (lastChange > (frames.at(-1) ?? 0)) frames.push(lastChange);
  return frames.length > 0 ? frames : [NIGHT_START];
}

/** One stored count: when it was true, and the votes in the race's candidate order. */
export interface CountAt { at: number; votes: number[] }

const sameVotes = (a: number[], b: number[]) => a.length === b.length && a.every((votes, index) => votes === b[index]);

/** Only the counts that differ from the one before, each with the time it was first seen. `counts` is in order. */
export function changesOnly<T extends CountAt>(counts: T[]): T[] {
  return counts.filter((count, index) => index === 0 || !sameVotes(count.votes, counts[index - 1].votes));
}

/** `[frame, as-of time, votes…]` for each frame where the newest count at or before it is a new one. */
export function framePoints(changes: CountAt[], frames: number[]): number[][] {
  const points: number[][] = [];
  let next = 0;
  let shown = -1;
  for (const [frame, at] of frames.entries()) {
    while (next < changes.length && changes[next].at <= at) next++;
    if (next - 1 === shown) continue;
    shown = next - 1;
    // A count that went up and back down between two frames leaves the frame as it was.
    const last = points.at(-1);
    if (last && sameVotes(last.slice(2), changes[shown].votes)) continue;
    points.push([frame, changes[shown].at, ...changes[shown].votes]);
  }
  return points;
}

/* ------------------------------------------------ Gaps ------------------------------------------------ */

/** A time somebody read the feed and got an answer. `finals` marks the 6-hourly passes that began in mid-November. */
export interface FeedRead { at: number; finals: boolean }

const FINALS_GAP = 13 * HOUR;
/** How long the feed can go unread before it counts as a gap: two replay steps, or two missed finals passes. */
const allowed = (from: FeedRead, to: FeedRead) => (from.finals || to.finals ? FINALS_GAP : 2 * stepAt(from.at));

/** The stretches between two reads that are too long. Reads before the first one are unknown, so it opens with a gap. */
export function unreadStretches(reads: FeedRead[]): Array<[FeedRead, FeedRead]> {
  const sorted = [{ at: 0, finals: false }, ...[...reads].sort((a, b) => a.at - b.at)];
  return sorted.slice(1).flatMap((read, index): Array<[FeedRead, FeedRead]> => (read.at - sorted[index].at > allowed(sorted[index], read) ? [[sorted[index], read]] : []));
}

/**
 * A race's gaps: the feed's unread stretches, less any moment one of the race's own counts was stored, between its
 * first poll closing and its last change. A race nobody is still counting has no gaps.
 */
export function raceGaps(stretches: Array<[FeedRead, FeedRead]>, ownCounts: number[], from: number, lastChange: number): GapRange[] {
  const gaps: GapRange[] = [];
  for (const [before, after] of stretches) {
    if (after.at <= from || before.at >= lastChange) continue;
    const inside = ownCounts.filter((at) => at > before.at && at < after.at).map((at) => ({ at, finals: false }));
    const marks = [{ at: Math.max(before.at, from), finals: before.finals }, ...inside.filter((mark) => mark.at > from), after];
    for (let index = 1; index < marks.length; index++) {
      const [a, b] = [marks[index - 1], marks[index]];
      if (a.at < lastChange && b.at - a.at > allowed(a, b)) gaps.push([a.at, b.at]);
    }
  }
  return gaps;
}

/**
 * A county's gaps: its race's, plus every stretch when the race's newest count came without this county.
 * `counts` says, for each of the race's stored counts in order, whether it held the county.
 */
export function countyGaps(counts: Array<{ at: number; held: boolean }>, gapsOfRace: GapRange[], from: number, lastChange: number): GapRange[] {
  const missing: GapRange[] = [];
  let since: number | null = null;
  for (const { at, held } of counts) {
    if (held && since !== null) {
      if (at - since > 2 * stepAt(since)) missing.push([since, at]);
      since = null;
    } else if (!held && since === null) {
      since = Math.max(at, from);
    }
  }
  return mergeGaps([...gapsOfRace, ...missing].filter(([start]) => start < lastChange));
}

/** Overlapping and touching gaps joined, in order. */
export function mergeGaps(gaps: GapRange[]): GapRange[] {
  const merged: GapRange[] = [];
  for (const [from, to] of [...gaps].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

/* ------------------------------------------- How the count came in ------------------------------------------- */

/** [time, votes counted, Democratic votes, Republican votes]. */
export type TotalPoint = [number, number, number, number];

/** Counts as one total and the two parties' votes. Nothing is listed before the first vote. */
export function totals(changes: CountAt[], parties: PartyCode[]): TotalPoint[] {
  const sum = (votes: number[], party?: PartyCode) => votes.reduce((total, count, index) => (party && parties[index] !== party ? total : total + count), 0);
  const points = changes.map(({ at, votes }): TotalPoint => [at, sum(votes), sum(votes, 'D'), sum(votes, 'R')]);
  const first = points.findIndex((point) => point[1] > 0);
  return first < 0 ? [] : points.slice(first);
}

/** The newest count of every series added up, at each moment any of them changed. */
export function sumSeries(series: TotalPoint[][]): TotalPoint[] {
  const events = series.flatMap((points, index) => points.map((point) => ({ index, point }))).sort((a, b) => a.point[0] - b.point[0]);
  const newest: TotalPoint[] = series.map(() => [0, 0, 0, 0]);
  const running = [0, 0, 0];
  const summed: TotalPoint[] = [];
  for (const { index, point } of events) {
    for (const part of [0, 1, 2]) running[part] += point[part + 1] - newest[index][part + 1];
    newest[index] = point;
    const last = summed.at(-1);
    const next: TotalPoint = [point[0], running[0], running[1], running[2]];
    if (last?.[0] === point[0]) summed[summed.length - 1] = next;
    else if (!last || last.slice(1).some((value, part) => value !== running[part])) summed.push(next);
  }
  return summed;
}

/** The first point from which the count stayed at or above `share` of the final total, or -1. */
function reachedAt(points: TotalPoint[], finalTotal: number, share: number): number {
  if (finalTotal <= 0) return -1;
  let reached = -1;
  for (let index = points.length - 1; index >= 0 && points[index][1] >= finalTotal * share; index--) reached = index;
  return reached;
}

/** The gap a point ended: the count passed the mark somewhere between the gap's start and the point. */
function gapBefore(points: TotalPoint[], index: number, gaps: GapRange[]): GapRange | null {
  const at = points[index][0];
  const previous = points[index - 1]?.[0] ?? 0;
  // A read and the count it stored can be seconds apart, so the gap may end up to one frame before the point.
  const gap = gaps.find(([from, to]) => from < at && to >= at - 5 * MINUTE && previous < to);
  return gap ? [gap[0], at] : null;
}

/** When the count passed a share of its final total: a time, a range when it passed inside a gap, or null. */
export function milestone(points: TotalPoint[], finalTotal: number, share: number, gaps: GapRange[]): MilestoneValue {
  const index = reachedAt(points, finalTotal, share);
  if (index < 0) return null;
  const gap = gapBefore(points, index, gaps);
  return gap ? { from: gap[0], to: gap[1] } : { at: points[index][0] };
}

const round2 = (value: number) => Math.round(value * 100) / 100 || 0;

/** Democratic minus Republican, in points of all votes. Null before the first vote. */
export const marginOf = (total: number, democratic: number, republican: number) => (total > 0 ? round2(((democratic - republican) / total) * 100) : null);

/** The margin in the first count that held a tenth of the final total, the final margin, and the difference. */
export function marginShift(points: TotalPoint[], final: { total: number; democratic: number; republican: number }, gaps: GapRange[]) {
  const finalMargin = marginOf(final.total, final.democratic, final.republican);
  const index = reachedAt(points, final.total, 0.1);
  const marginAt10 = index < 0 || gapBefore(points, index, gaps) ? null : marginOf(points[index][1], points[index][2], points[index][3]);
  return { marginAt10, finalMargin, shift: marginAt10 === null || finalMargin === null ? null : round2(finalMargin - marginAt10) };
}

/** The total fell at least once. */
export const wentDown = (points: TotalPoint[]) => points.some((point, index) => index > 0 && point[1] < points[index - 1][1]);

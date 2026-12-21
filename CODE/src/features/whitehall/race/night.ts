import type { Epoch, ReplayRaceData } from "../api/types";
import type { ReplayNight } from "../replay/engine";

export type RaceAnswer = Extract<ReplayRaceData, { available: true }>;

const MINUTE = 60;
const HOUR = 3600;
/** 6:00 PM ET on Nov 3, 2026, when the first polls closed. The replay's night starts here. */
export const NIGHT_START = Date.UTC(2026, 10, 3, 23) / 1000;
const NIGHT_OVER = NIGHT_START + 12 * HOUR;
const FIRST_DAYS_OVER = NIGHT_OVER + 48 * HOUR;
/** The replay API's steps (backend/src/features/replay/night.ts): 5 minutes on the night, 30 for two days, then hourly. */
const stepAt = (at: Epoch) => (at < NIGHT_OVER ? 5 * MINUTE : at < FIRST_DAYS_OVER ? 30 * MINUTE : HOUR);

/** Every moment the scrubber stops on, from the first polls closing to `last`, which is always the final one. */
export function framesTo(last: Epoch): Epoch[] {
  const frames: Epoch[] = [];
  for (let at = NIGHT_START; at < last; at += stepAt(at)) frames.push(at);
  frames.push(Math.max(last, NIGHT_START));
  return frames;
}

/**
 * One race's night in the shape of the whole night's, so the replay's engine, axis, scrubber and charts work on it
 * unchanged. The frames run to the race's last change, its last call or its last price, whichever came last.
 */
export function raceNight({ contest, calls, prices }: RaceAnswer): ReplayNight {
  const times = [...contest.points.map((point) => point[0]), ...calls.flatMap((call) => [call.at, call.retractedAt ?? NIGHT_START]), ...prices.map((point) => point[0])];
  const frames = framesTo(Math.max(NIGHT_START, ...times));
  // `[frame, as-of time, votes…]` at each frame where a newer count shows, as the whole night's points are.
  const points: number[][] = [];
  let next = 0;
  frames.forEach((at, frame) => {
    const before = next;
    while (next < contest.points.length && contest.points[next][0] <= at) next++;
    if (next > before) points.push([frame, contest.points[next - 1][1], ...contest.points[next - 1].slice(2)]);
  });
  const lastCall = Math.max(NIGHT_START, ...calls.map((call) => call.at));
  return {
    available: true, year: 2026, start: NIGHT_START, firstClose: contest.pollsClose ?? NIGHT_START, lastCall, end: frames[frames.length - 1],
    frames, contests: [{ ...contest, points }], calls,
  };
}

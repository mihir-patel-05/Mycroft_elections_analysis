import { HOUSE_SEATS, HOUSE_TO_CONTROL, SENATE_NOT_UP, SENATE_SEATS, SENATE_TO_CONTROL } from "@/features/simulator/midterms/races2026";
import type { Epoch, Party, RaceCode, ReplayCall, ReplayContest, ReplayData, ReplayPricesData } from "../api/types";

/**
 * The night at any moment. The browser holds the whole record, so a moment is worked out here and never fetched.
 * Pure: the same record and time always give the same answer. Every count is the newest stored snapshot at or
 * before the moment; nothing is interpolated.
 */
export type ReplayNight = Extract<ReplayData, { available: true }>;
export type ReplayPrices = Extract<ReplayPricesData, { available: true }>;

/**
 * What one race looks like at a moment. Each is drawn and worded differently:
 * open = polls open and no votes; waiting = no votes yet after the polls closed (or their closing time is not
 * known); tied = an exact tie for first; runoff = called for two candidates, so nobody has won the seat.
 */
export type RaceStatus = "unopposed" | "open" | "waiting" | "tied" | "leading" | "called" | "runoff";

export interface RaceMoment {
  code: RaceCode;
  contest: ReplayContest;
  status: RaceStatus;
  /** Votes in `contest.candidates` order. Null until a snapshot has any votes: never a row of zeros. */
  votes: number[] | null;
  total: number;
  /** The snapshot's own time, not the moment's. */
  asOf: Epoch | null;
  /** Votes as a percentage of the final count. Over 100 when a later correction lowered the count. */
  share: number | null;
  /** Democratic minus Republican, in points of all votes. */
  margin: number | null;
  /** Candidates by votes, as indexes: who is first and second. Null on no votes, and `leader` is null on a tie. */
  leader: number | null;
  runnerUp: number | null;
  /** Points between the top two, whatever their parties. Null with fewer than two candidates. */
  lead: number | null;
  /** The call in force, when one candidate has been called the winner. */
  call: ReplayCall | null;
  /** Calls that sent candidates to a runoff. */
  advanced: ReplayCall[];
  pollsClosed: boolean;
  /** No snapshot was stored around this moment, so the numbers are from before the gap. */
  inGap: boolean;
}

interface Track {
  contest: ReplayContest;
  /** When each point became the newest one. */
  times: Float64Array;
  calls: ReplayCall[];
  /** Two different candidates are called at some time, so every call here means "goes to a runoff". */
  runoff: boolean;
  last: { key: string; moment: RaceMoment } | null;
}

export interface LogEntry { at: Epoch; kind: "called" | "runoff" | "withdrawn"; call: ReplayCall; contest: ReplayContest | null }

export interface ReplayIndex {
  night: ReplayNight;
  tracks: Track[];
  byCode: Map<RaceCode, number>;
  /** Calls and withdrawals in order of time. */
  log: LogEntry[];
  /** Frames where something was called or withdrawn, ascending, each once. */
  callFrames: number[];
  /** Frames where any count or call changed. Play skips the others once the night is over. */
  activeFrames: Uint8Array;
  /** When each state's last polls closed, for states where that is known. */
  closings: Map<string, Epoch>;
}

/** The last of `length` items whose time is at or before `at`, or -1. Times are ascending. */
export function lastBy(length: number, timeOf: (index: number) => number, at: number): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (timeOf(middle) <= at) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
export const lastAtOrBefore = (times: ArrayLike<number>, at: number) => lastBy(times.length, (index) => times[index], at);

/** The first frame at or after a time, so an event is on screen at the frame that stands for it. */
export function frameShowing(frames: Epoch[], at: Epoch): number {
  return Math.min(frames.length - 1, lastAtOrBefore(frames, at - 1) + 1);
}

export const within = (gaps: Array<[Epoch, Epoch]>, at: Epoch) => gaps.some(([from, to]) => at >= from && at < to);

export function buildIndex(night: ReplayNight): ReplayIndex {
  const callsByCode = new Map<RaceCode, ReplayCall[]>();
  for (const call of night.calls) callsByCode.set(call.code, [...(callsByCode.get(call.code) ?? []), call]);

  const activeFrames = new Uint8Array(night.frames.length);
  const closings = new Map<string, Epoch>();
  const tracks = night.contests.map((contest): Track => {
    const calls = callsByCode.get(contest.code) ?? [];
    for (const [frame] of contest.points) activeFrames[frame] = 1;
    if (contest.pollsClose !== null) closings.set(contest.state, Math.max(contest.pollsClose, closings.get(contest.state) ?? 0));
    // A withdrawn call followed by a call for someone else is a correction, not a runoff.
    const standing = new Set(calls.filter((call) => call.retractedAt === null).map((call) => call.candidateId));
    return { contest, calls, runoff: standing.size > 1, times: Float64Array.from(contest.points, ([frame]) => night.frames[frame]), last: null };
  });
  const byCode = new Map(tracks.map((track, index) => [track.contest.code, index]));

  const log = night.calls.flatMap((call): LogEntry[] => {
    const track = tracks[byCode.get(call.code) ?? -1];
    const contest = track?.contest ?? null;
    const entry: LogEntry = { at: call.at, kind: track?.runoff ? "runoff" : "called", call, contest };
    return call.retractedAt === null ? [entry] : [entry, { at: call.retractedAt, kind: "withdrawn", call, contest }];
  }).sort((a, b) => a.at - b.at || a.call.code.localeCompare(b.call.code));
  const callFrames = [...new Set(log.map((entry) => frameShowing(night.frames, entry.at)))];
  for (const frame of callFrames) activeFrames[frame] = 1;

  return { night, tracks, byCode, log, callFrames, activeFrames, closings };
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** Democratic minus Republican, in points of all votes: two Democrats against one Republican adds both Democrats. */
export function marginOf(candidates: Array<{ party: Party }>, votes: number[]): number | null {
  const total = sum(votes);
  if (total === 0) return null;
  let difference = 0;
  candidates.forEach(({ party }, index) => {
    if (party === "D") difference += votes[index];
    if (party === "R") difference -= votes[index];
  });
  return (difference / total) * 100;
}

/** First and second by votes. A tie for first has no leader. */
export function rank(votes: number[]): { leader: number | null; runnerUp: number | null; lead: number | null } {
  let first = -1;
  let second = -1;
  votes.forEach((count, index) => {
    if (first < 0 || count > votes[first]) {
      second = first;
      first = index;
    } else if (second < 0 || count > votes[second]) second = index;
  });
  const total = sum(votes);
  if (total === 0) return { leader: null, runnerUp: null, lead: null };
  if (second < 0) return { leader: first, runnerUp: null, lead: null };
  const tied = votes[first] === votes[second];
  return { leader: tied ? null : first, runnerUp: tied ? null : second, lead: ((votes[first] - votes[second]) / total) * 100 };
}

function raceAt(track: Track, at: Epoch): RaceMoment {
  const { contest } = track;
  const point = lastAtOrBefore(track.times, at);
  const pollsClosed = contest.pollsClose !== null && at >= contest.pollsClose;
  const inGap = within(contest.gaps, at);
  const standing = track.calls.filter((call) => call.at <= at && (call.retractedAt === null || call.retractedAt > at));
  // Nearly every race is unchanged from one frame to the next. Handing back the same object lets its row skip drawing.
  const key = `${point}|${pollsClosed}|${inGap}|${standing.map((call) => `${call.candidateId}${call.at}`).join()}`;
  if (track.last?.key === key) return track.last.moment;

  const counted = point < 0 ? null : contest.points[point].slice(2);
  const total = counted ? sum(counted) : 0;
  const votes = total > 0 ? counted : null;
  const { leader, runnerUp, lead } = votes ? rank(votes) : { leader: null, runnerUp: null, lead: null };
  const call = track.runoff ? null : standing[standing.length - 1] ?? null;
  const advanced = track.runoff ? standing : [];
  const status: RaceStatus = call ? "called"
    : advanced.length ? "runoff"
      : contest.kind === "unopposed" ? "unopposed"
        : !votes ? (contest.pollsClose !== null && !pollsClosed ? "open" : "waiting")
          : leader === null ? "tied" : "leading";
  const moment: RaceMoment = {
    code: contest.code, contest, status, votes, total, leader, runnerUp, lead, call, advanced, pollsClosed, inGap,
    asOf: votes ? contest.points[point][1] : null,
    share: votes && contest.final.total > 0 ? (total / contest.final.total) * 100 : null,
    margin: votes ? marginOf(contest.candidates, votes) : null,
  };
  track.last = { key, moment };
  return moment;
}

type BySide = { D: number; R: number };
type ByParty = { D: number; R: number; O: number };

export interface ChamberSeats {
  seats: number;
  majority: number;
  /** Senate seats not on the 2026 ballot, by the party that holds them. */
  notUp: BySide;
  called: ByParty;
  /** Ahead in the count and not called. Never added to a party's seats. */
  leading: ByParty;
  tied: number;
  /** Going to a runoff. */
  runoff: number;
  /** Unopposed and not called yet. */
  unopposed: number;
  /** Polls closed, no votes. */
  waiting: number;
  open: number;
  /** On the ballot and not in our record at all. */
  missing: number;
}

const CHAMBERS = {
  senate: { seats: SENATE_SEATS, majority: SENATE_TO_CONTROL, notUp: SENATE_NOT_UP },
  house: { seats: HOUSE_SEATS, majority: HOUSE_TO_CONTROL, notUp: { D: 0, R: 0 } },
};

export function seatsOf(office: "senate" | "house", races: RaceMoment[]): ChamberSeats {
  const { seats, majority, notUp } = CHAMBERS[office];
  const count: ChamberSeats = {
    seats, majority, notUp, called: { D: 0, R: 0, O: 0 }, leading: { D: 0, R: 0, O: 0 },
    tied: 0, runoff: 0, unopposed: 0, waiting: 0, open: 0, missing: seats - notUp.D - notUp.R,
  };
  for (const race of races) {
    if (race.contest.office !== office) continue;
    count.missing--;
    if (race.status === "called") count.called[race.call!.party]++;
    else if (race.status === "leading") count.leading[race.contest.candidates[race.leader!].party]++;
    else count[race.status]++;
  }
  return count;
}

export interface Moment {
  at: Epoch;
  /** In `night.contests` order. */
  races: RaceMoment[];
  senate: ChamberSeats;
  house: ChamberSeats;
  /** Calls and withdrawals so far: the first `logged` entries of `index.log`. */
  logged: number;
  called: number;
  /** Races whose numbers are from before a gap in the feed. */
  inGap: number;
  statesClosed: number;
}

export function momentAt(index: ReplayIndex, at: Epoch): Moment {
  const races = index.tracks.map((track) => raceAt(track, at));
  let logged = 0;
  while (logged < index.log.length && index.log[logged].at <= at) logged++;
  let statesClosed = 0;
  for (const close of index.closings.values()) if (close <= at) statesClosed++;
  return {
    at, races, logged, statesClosed,
    senate: seatsOf("senate", races),
    house: seatsOf("house", races),
    called: races.filter((race) => race.status === "called").length,
    inGap: races.filter((race) => race.inGap).length,
  };
}

export const raceIn = (index: ReplayIndex, moment: Moment, code: RaceCode | null): RaceMoment | null => {
  const position = code === null ? undefined : index.byCode.get(code);
  return position === undefined ? null : moment.races[position];
};

/** Below this share of the final count a race is "close" only because almost nothing is in. */
export const CLOSEST_MIN_SHARE = 10;

/** The narrowest races at a moment, by the gap between the top two whatever their parties. */
export function closestRaces(races: RaceMoment[], office: "senate" | "house" | "all", limit: number): { rows: RaceMoment[]; tooEarly: number } {
  const counted = races.filter((race) => (office === "all" || race.contest.office === office) && race.lead !== null && race.contest.kind !== "unopposed");
  const enough = counted.filter((race) => race.share !== null && race.share >= CLOSEST_MIN_SHARE);
  return {
    rows: enough.sort((a, b) => a.lead! - b.lead! || a.code.localeCompare(b.code)).slice(0, limit),
    tooEarly: counted.length - enough.length,
  };
}

/* ---------------------------------------- Market prices ---------------------------------------- */

/** One hourly mark. A missing side stays missing: it is not 1 minus the other. */
export interface PriceMark { hour: Epoch; d: number | null; r: number | null }
export type PricePoint = [Epoch, number | null, number | null];
export type PriceIndex = Map<RaceCode, PricePoint[]>;

export const indexPrices = (prices: ReplayPrices): PriceIndex => new Map(prices.contests.map(({ code, points }) => [code, points]));

/** The newest hourly mark at or before a moment that has any price. */
export function priceAt(points: PricePoint[] | undefined, at: Epoch): PriceMark | null {
  if (!points) return null;
  for (let index = points.length - 1; index >= 0; index--) {
    const [hour, d, r] = points[index];
    if (hour <= at && (d !== null || r !== null)) return { hour, d, r };
  }
  return null;
}

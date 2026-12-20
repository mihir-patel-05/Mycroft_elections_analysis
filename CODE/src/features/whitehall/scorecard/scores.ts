import { raceLabel, raceTitle } from "@/features/war-room/raceCodes";
import type { Party, RaceScore, RaceSignal, ScorecardData, SignalId, SignalScore } from "../api/types";
import { DASH, margin, PARTY_NAMES, percent, points, price } from "../format";
import type { Filters, Sort } from "./params";

/** The scorecard when there is one. Every score in it was computed by the API; this file only words and orders them. */
export type Scorecard = Extract<ScorecardData, { available: true }>;
export type SignalType = SignalScore["type"];

/** Below these, one race moves the figure enough that the screen says so. */
export const FEW_RACES = 30;
export const FEW_IN_BAND = 20;

/** What a signal is, in words that don't depend on the data. The price type is the one our hourly snapshots store. */
export const SIGNAL_ABOUT: Record<SignalId, string> = {
  "kalshi-price": "Kalshi, hourly snapshot. The midpoint between the best offers to buy and to sell, or the last trade when there was no midpoint.",
  "poll-average": "The leader's margin in the average of public polls, in points.",
};

/** "81¢" for a price. For a poll average "D+3.8", "R+3.8", "Other +3.8", or "Tie", which belongs to neither party. */
export function signalValue(type: SignalType, value: number, favours: Party) {
  if (type === "market price") return price(value);
  if (value === 0) return "Tie";
  return favours === "O" ? `Other +${points(value)}` : margin(favours === "D" ? Math.abs(value) : -Math.abs(value));
}
/** "Republican, 81¢". The poll wording already names the side. */
export function favoured(type: SignalType, value: number, favours: Party) {
  const text = signalValue(type, value, favours);
  return type === "poll average" && value === 0 ? text : `${PARTY_NAMES[favours]}, ${text}`;
}
/** The squared error of a price, or a poll average's miss in points. */
export const errorText = (type: SignalType, error: number) => (type === "market price" ? error.toFixed(3) : `${points(error)} pts`);

/**
 * The final margin. It is Democratic minus Republican, so when an independent wins it says nothing about the winner
 * and is labelled as what it is.
 */
export function finalMargin(race: Pick<RaceScore, "winner" | "margin">) {
  if (race.margin === null) return "No margin";
  return race.winner === "O" ? `${margin(race.margin)} between the two parties` : margin(race.margin);
}

export interface Share { right: number; of: number }
export const shareText = ({ right, of }: Share) => (of === 0 ? DASH : percent((100 * right) / of));
/** How far one race moves "races called right", in points. Null when there are none. */
export const oneRaceMoves = (of: number) => (of === 0 ? null : 100 / of);

export const signalOf = (race: RaceScore, id: SignalId): RaceSignal | null => race.signals.find((item) => item.signal === id) ?? null;

/** Races the API left out without giving a reason. Counted, so nothing goes missing silently. */
export const unexplained = (signal: SignalScore) => signal.of - signal.scored - signal.notScored.reduce((sum, item) => sum + item.count, 0);

/** The words the text filter looks in: code, state, district and winner. */
const haystack = (race: RaceScore) => `${race.code} ${raceLabel(race.code)} ${raceTitle(race.code)} ${race.winnerName ?? ""}`.toLowerCase();

export function matches(race: RaceScore, { office, state, result, text }: Filters) {
  if (office && race.office !== office) return false;
  if (state && race.state !== state) return false;
  if (result === "certified" || result === "provisional") {
    if (race.certified !== (result === "certified")) return false;
  } else if (result) {
    const [id, outcome] = result.split(":") as [SignalId, string];
    const signal = signalOf(race, id);
    if (outcome !== (signal === null ? "none" : signal.right ? "right" : "wrong")) return false;
  }
  const words = text.trim().toLowerCase();
  return !words || haystack(race).includes(words);
}

function sortValue(race: RaceScore, key: Sort["key"]): number | null {
  if (key === "race") return null;
  // Closest first: a one-point race is close whoever won it.
  if (key === "margin") return race.margin === null ? null : Math.abs(race.margin);
  const [id, field] = key.split(".") as [SignalId, "value" | "error"];
  return signalOf(race, id)?.[field] ?? null;
}
const byCode = (a: RaceScore, b: RaceScore) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

/** Races with nothing to sort by stay at the end in both directions: missing is not a low score. */
export function sortRaces(races: RaceScore[], { key, descending }: Sort): RaceScore[] {
  const way = descending ? -1 : 1;
  if (key === "race") return [...races].sort((a, b) => way * byCode(a, b));
  return [...races].sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    if (x === null || y === null) return x === y ? byCode(a, b) : x === null ? 1 : -1;
    return way * (x - y) || byCode(a, b);
  });
}

export interface Dot {
  from: number;
  to: number;
  races: number;
  won: number;
  /** From 0 to 1 along each axis. */
  x: number;
  y: number;
  few: boolean;
}
/**
 * Where each price band's dot goes. Both axes share one range, so the line for a perfect match runs corner to
 * corner. The range starts at 50¢ when everything is above it, and at 0 otherwise.
 */
export function calibrationDots(bins: Scorecard["calibration"][number]["bins"]): { low: number; dots: Dot[] } {
  const low = bins.every((bin) => bin.from >= 0.5 && bin.wonShare >= 0.5) ? 0.5 : 0;
  const place = (value: number) => Math.min(1, Math.max(0, (value - low) / (1 - low)));
  return {
    low,
    dots: bins.map((bin) => ({
      from: bin.from,
      to: bin.to,
      races: bin.races,
      won: Math.round(bin.wonShare * bin.races),
      x: place(bin.meanPrice),
      y: place(bin.wonShare),
      few: bin.races < FEW_IN_BAND,
    })),
  };
}

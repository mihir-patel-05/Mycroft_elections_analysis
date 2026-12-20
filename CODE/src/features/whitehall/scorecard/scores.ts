import { raceLabel, raceTitle } from "@/features/war-room/raceCodes";
import type { Party, RaceScore, RaceSignal, ScorecardData, SignalId, SignalScore, SourceNote } from "../api/types";
import { DASH, dateEt, dateTimeEt, margin, PARTY_NAMES, percent, points, price } from "../format";
import type { Filters, Sort } from "./params";

/** The scorecard when there is one. Every score in it was computed by the API; this file only words and orders them. */
export type Answer = Extract<ScorecardData, { available: true }>;
/** What one signal said. `favours` is null when its sides were exactly level. */
export type Said = Omit<RaceSignal, "favours"> & { favours: Party | null };
export type Race = Omit<RaceScore, "signals"> & { signals: Said[] };
export type Scorecard = Omit<Answer, "races"> & { races: Race[] };

/**
 * The contract has no "nobody", so the API sends a level signal as "O" and not right. It also lists every race a
 * signal leaned the wrong way on, so an "O" that is not right and not listed there was level, not an independent.
 */
export function markLevel(answer: Answer): Scorecard {
  const leaned = new Set(answer.misses.map((miss) => `${miss.signal} ${miss.code}`));
  return {
    ...answer,
    races: answer.races.map((race) => ({
      ...race,
      signals: race.signals.map((item) => (item.favours === "O" && !item.right && !leaned.has(`${item.signal} ${race.code}`) ? { ...item, favours: null } : item)),
    })),
  };
}
export type Outcome = "right" | "wrong" | "level" | "none";
export const outcomeOf = (said: Said | null): Outcome => (said === null ? "none" : said.favours === null ? "level" : said.right ? "right" : "wrong");

/** A poll average is dated by the day its newest poll ended. Reading that day as a moment would show the evening before. */
export const isDay = (asOf: string) => /^\d{4}-\d{2}-\d{2}$/.test(asOf);
export const asOfText = (asOf: string) => (isDay(asOf) ? dateEt(`${asOf}T12:00:00Z`) : dateTimeEt(asOf));
export const sourceTime = ({ asOf }: SourceNote) => (asOf === null ? "time not known" : isDay(asOf) ? `newest poll ended ${asOfText(asOf)}` : `as of ${asOfText(asOf)}`);
export type SignalType = SignalScore["type"];

/** Below these, one race moves the figure enough that the screen says so. */
export const FEW_RACES = 30;
export const FEW_IN_BAND = 20;

/** What a signal is, in words that don't depend on the data. The price type is the one our hourly snapshots store. */
export const SIGNAL_ABOUT: Record<SignalId, string> = {
  "kalshi-price": "Kalshi, hourly snapshot. The midpoint between the best offers to buy and to sell, or the last trade when there was no midpoint.",
  "poll-average": "The leader's margin, in points, in our average of the public polls VoteHub collects.",
};

/** A price in cents. No stored price is 0 or 1, so one that would round to 0¢ or 100¢ says which side of it it is on. */
export function cents(value: number) {
  if (value < 1 && value >= 0.995) return ">99¢";
  if (value > 0 && value < 0.005) return "<1¢";
  return price(value);
}
/** "81¢" for a price. For a poll average "D+3.8", "R+3.8", "Other +3.8", or "Tie". */
export function signalValue(type: SignalType, value: number, favours: Party | null) {
  if (type === "market price") return cents(value);
  if (favours === null || value === 0) return "Tie";
  return favours === "O" ? `Other +${points(value)}` : margin(favours === "D" ? Math.abs(value) : -Math.abs(value));
}
/** "Republican, 81¢". The poll wording already names the side. */
export const favoured = (type: SignalType, value: number, favours: Party) => `${PARTY_NAMES[favours]}, ${signalValue(type, value, favours)}`;
/** Three decimals, as Brier scores are usually written. A small error never reads as none. */
export const brierText = (value: number) => (value > 0 && value < 0.0005 ? "<0.001" : value.toFixed(3));
export const errorText = (type: SignalType, error: number) => (type === "market price" ? brierText(error) : `${points(error)} pts`);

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

export const signalOf = (race: Race, id: SignalId): Said | null => race.signals.find((item) => item.signal === id) ?? null;

/** Races the API left out without giving a reason. Counted, so nothing goes missing silently. */
export const unexplained = (signal: SignalScore) => signal.of - signal.scored - signal.notScored.reduce((sum, item) => sum + item.count, 0);

/** The words the text filter looks in: code, state, district and winner. */
const haystack = (race: Race) => `${race.code} ${raceLabel(race.code)} ${raceTitle(race.code)} ${race.winnerName ?? ""}`.toLowerCase();

export function matches(race: Race, { office, state, result, text }: Filters) {
  if (office && race.office !== office) return false;
  if (state && race.state !== state) return false;
  if (result === "certified" || result === "provisional") {
    if (race.certified !== (result === "certified")) return false;
  } else if (result) {
    const [id, outcome] = result.split(":") as [SignalId, string];
    if (outcome !== outcomeOf(signalOf(race, id))) return false;
  }
  const words = text.trim().toLowerCase();
  return !words || haystack(race).includes(words);
}

function sortValue(race: Race, key: Sort["key"]): number | null {
  if (key === "race") return null;
  // Closest first: a one-point race is close whoever won it.
  if (key === "margin") return race.margin === null ? null : Math.abs(race.margin);
  const [id, field] = key.split(".") as [SignalId, "value" | "error"];
  return signalOf(race, id)?.[field] ?? null;
}
const byCode = (a: Race, b: Race) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

/** Races with nothing to sort by stay at the end in both directions: missing is not a low score. */
export function sortRaces(races: Race[], { key, descending }: Sort): Race[] {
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
  /** How high the dot would be if the price matched how often those sides won. */
  match: number;
  few: boolean;
}
/** The lowest round figure at or under every value, so nothing falls off the chart. */
const floorOf = (values: number[]) => [0.5, 0.4].find((low) => values.every((value) => value >= low)) ?? 0;
export const ticksFrom = (low: number) => (low === 0 ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].filter((tick) => tick >= low));

/**
 * Where each price band's dot goes. A favourite in a race with three or more sides can be under 50¢, and a small band
 * can win less often than its price, so each axis starts as low as its own values need.
 */
export function calibrationDots(bins: Answer["calibration"][number]["bins"]) {
  const lowPrice = floorOf(bins.map((bin) => bin.meanPrice));
  const lowShare = Math.min(lowPrice, floorOf(bins.map((bin) => bin.wonShare)));
  const across = (value: number) => (value - lowPrice) / (1 - lowPrice);
  const up = (value: number) => (value - lowShare) / (1 - lowShare);
  return {
    lowPrice,
    lowShare,
    across,
    up,
    dots: bins.map((bin): Dot => ({
      from: bin.from,
      to: bin.to,
      races: bin.races,
      won: Math.round(bin.wonShare * bin.races),
      x: across(bin.meanPrice),
      y: up(bin.wonShare),
      match: up(bin.meanPrice),
      few: bin.races < FEW_IN_BAND,
    })),
  };
}

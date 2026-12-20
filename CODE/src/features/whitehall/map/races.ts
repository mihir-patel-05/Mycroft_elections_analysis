import type { OddsRace } from "@/features/election-monitor/oddsMap";
import { closingFor } from "@/features/war-room/night/pollClosings";
import { isUncountedUnopposed, progressLabel, type LiveCandidate, type LiveRace } from "@/features/war-room/results/liveResults";
import type { Party, RaceCode, ReplayPricesData } from "../api/types";
import { percent, sideOf, votes } from "../format";
import type { MapMoment } from "./types";

/**
 * One reading of a race, whether it comes from the results feed or from a moment of the replay, so Results and Flip
 * watch can't disagree about who leads.
 */
export type RaceStage = "called" | "leading" | "tied" | "waiting" | "open" | "missing";
export interface RaceReading {
  stage: RaceStage;
  /** The winner once called, the leader before. Null for a tie and before any votes. */
  party: Party | null;
  /** Null when the source doesn't say. The same as `party` when two of one party finish first and second. */
  runnerUp: Party | null;
  /** Points between first and second, never negative. */
  lead: number | null;
  /** The count in words, most important first. */
  lines: string[];
  note?: "unopposed" | "runoff";
}

export const toParty = (letter: string | null | undefined): Party => (letter === "D" || letter === "R" ? letter : "O");
const MISSING: RaceReading = { stage: "missing", party: null, runnerUp: null, lead: null, lines: [] };

const letter = (candidate: LiveCandidate) => candidate.party ?? "no party";
const standing = (candidate: LiveCandidate) => `${candidate.name} (${letter(candidate)}) ${percent(candidate.pct)}`;

/** When the last polls in a state close, in epoch milliseconds. */
function lastClose(state: string) {
  const closing = closingFor(state);
  return closing ? closing.last ?? closing.close : null;
}

export function readLive(race: LiveRace | undefined, now: number = Date.now()): RaceReading {
  if (!race) return MISSING;
  const [first, second] = race.candidates;
  const status = race.finalStatus?.status;
  if (isUncountedUnopposed(race)) {
    const winner = race.winner ?? first;
    return { stage: "called", party: toParty(winner?.party), runnerUp: null, lead: null, note: "unopposed", lines: [...(winner ? [`${winner.name} (${letter(winner)})`] : []), "No votes are printed for an unopposed race"] };
  }
  if (race.totalVotes === 0 && !race.winner) {
    const close = lastClose(race.code.slice(0, 2));
    return { ...MISSING, stage: close !== null && now < close ? "open" : "waiting" };
  }
  const note = status === "UNOPPOSED" ? ("unopposed" as const) : status === "RUNOFF" ? ("runoff" as const) : undefined;
  const count = [`${votes(race.totalVotes)} votes`, progressLabel(race)].join(" · ");
  const lines = [...(second ? [`${standing(first)}, ${standing(second)}`] : [standing(first)]), count];
  if (race.winner) {
    const other = race.candidates.find((candidate) => candidate.id !== race.winner!.id);
    return { stage: "called", party: toParty(race.winner.party), runnerUp: other ? toParty(other.party) : null, lead: race.marginPts, lines, note };
  }
  if (second && first.votes === second.votes) return { stage: "tied", party: null, runnerUp: null, lead: 0, lines, note };
  return { stage: "leading", party: toParty(first.party), runnerUp: second ? toParty(second.party) : null, lead: race.marginPts, lines, note };
}

export function readMoment(entry: ReturnType<MapMoment["results"]["get"]>): RaceReading {
  if (!entry) return MISSING;
  const lead = entry.margin === null ? null : Math.abs(entry.margin);
  const counted = entry.shareCounted === null ? null : `${percent(entry.shareCounted, entry.shareCounted < 99 ? 0 : 1)} of the final count`;
  const lines = entry.votes > 0 ? [[`${votes(entry.votes)} votes`, counted].filter(Boolean).join(" · ")] : [];
  const note = entry.unopposed ? ("unopposed" as const) : entry.runoff ? ("runoff" as const) : undefined;
  // A margin is between the two parties; when someone else leads, or two of one party do, it says nothing about the lead.
  const side = sideOf(entry.margin);
  if (entry.called) return { stage: "called", party: entry.called, runnerUp: null, lead: side === entry.called ? lead : null, lines, note };
  if (entry.votes === 0) return { ...MISSING, stage: entry.pollsClosed ? "waiting" : "open", note };
  if (!entry.leader) return { stage: "tied", party: null, runnerUp: null, lead: 0, lines, note };
  return { stage: "leading", party: entry.leader, runnerUp: null, lead: side === entry.leader ? lead : null, lines, note };
}

/** What the market said about one race. */
export interface PriceReading {
  /** Null when the top two prices are the same, or the price we have can't say who leads. */
  party: Party | null;
  /** 0 to 1. The leader's price, or the shared one in a tie. */
  price: number;
  tied: boolean;
  /** "Democratic 72¢, Republican 29¢". */
  line: string;
  /** Epoch seconds. */
  at: number | null;
}

const cents = (value: number) => `${Math.round(value * 100)}¢`;

export function readPrices(d: number | null, r: number | null, at: number | null): PriceReading | null {
  const line = [d === null ? null : `Democratic ${cents(d)}`, r === null ? null : `Republican ${cents(r)}`].filter(Boolean).join(", ");
  if (d !== null && r !== null) return { party: d === r ? null : d > r ? "D" : "R", price: Math.max(d, r), tied: d === r, line, at };
  const only = d ?? r;
  if (only === null) return null;
  // One side's price names a leader only when it is above even.
  return { party: only > 0.5 ? (d !== null ? "D" : "R") : null, price: only, tied: false, line: `${line}, no other price stored`, at };
}

export function readMarket(race: OddsRace | undefined): PriceReading | null {
  const priced = (race?.markets ?? []).filter((market) => market.pricePercent !== null).sort((a, b) => b.pricePercent! - a.pricePercent!);
  if (!race || priced.length === 0) return null;
  const updated = Math.max(...priced.map((market) => Date.parse(market.updatedAt) / 1000));
  return {
    party: race.leader ? toParty(race.leader.party) : null,
    price: priced[0].pricePercent! / 100,
    tied: !race.leader,
    line: priced.slice(0, 3).map((market) => `${market.outcome} ${cents(market.pricePercent! / 100)}`).join(", "),
    at: Number.isFinite(updated) ? updated : null,
  };
}

/** Each race's last stored price at or before `cutoff` (epoch seconds). */
export function storedPrices(data: Extract<ReplayPricesData, { available: true }>, cutoff: number): Map<RaceCode, PriceReading> {
  const prices = new Map<RaceCode, PriceReading>();
  for (const contest of data.contests) {
    for (let i = contest.points.length - 1; i >= 0; i--) {
      const [hour, d, r] = contest.points[i];
      const reading = hour <= cutoff ? readPrices(d, r, hour) : null;
      if (reading) {
        prices.set(contest.code, reading);
        break;
      }
    }
  }
  return prices;
}

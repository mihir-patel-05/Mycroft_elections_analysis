import type { KalshiFeedStatus } from "@/features/election-monitor/useKalshiLive";
import type { LiveBoard } from "@/features/war-room/results/liveResults";
import type { LiveResultsState } from "@/features/war-room/results/useLiveResults";
import { dateTimeEt } from "../format";

/**
 * What the status line says about each feed. `fresh` picks the mark's shape, filled or dashed; the words always say the
 * same thing, so neither colour nor shape is the only cue. Loading, switched off and failed each read differently.
 */
export interface Feed {
  name: string;
  text: string;
  fresh: boolean;
}

/** Every Senate and House seat on the 2026 ballot: 35 + 435. */
export const RACES_2026 = 470;

/** Why there is no board, in a few words. Null when there is one. */
function noBoard(state: LiveResultsState): string | null {
  switch (state.kind) {
    case "ready": return state.board.source.health === "NOT_CONFIGURED" ? "no results yet" : null;
    case "loading": return "loading";
    case "unavailable": return "could not be loaded";
    case "switched-off": return "switched off at the source";
    default: return "not connected";
  }
}

export function resultsFeed(state: LiveResultsState): Feed {
  const why = noBoard(state);
  if (why || state.kind !== "ready") return { name: "Results", text: why ?? "not connected", fresh: false };
  const { board, delayed } = state;
  const late = delayed || board.freshness === "STALE" || board.source.health === "STALE" || board.source.health === "UNAVAILABLE";
  const checked = late && board.source.lastSuccessfulAt ? `, last checked ${dateTimeEt(board.source.lastSuccessfulAt)}` : "";
  return { name: "Results", text: `${board.source.name}, last changed ${dateTimeEt(board.updatedAt)}${checked}`, fresh: !late };
}

export function callsFeed(state: LiveResultsState): Feed {
  const why = noBoard(state);
  if (why || state.kind !== "ready") return { name: "Calls", text: why ?? "not connected", fresh: false };
  const called = [...state.board.races.values()].filter((race) => race.winner);
  const latest = called.flatMap((race) => race.calls.map((call) => call.calledAt)).filter(Boolean).sort().at(-1);
  if (!called.length) return { name: "Calls", text: "none yet", fresh: false };
  return { name: "Calls", text: `${called.length} of ${RACES_2026} races${latest ? `, latest ${dateTimeEt(latest)}` : ""}`, fresh: true };
}

/** Prices are labelled as what they are wherever they appear. */
export function pricesFeed(status: KalshiFeedStatus, liveAt: number | null): Feed {
  const from = liveAt === null ? "" : `, from ${dateTimeEt(new Date(liveAt))}`;
  const text: Record<KalshiFeedStatus, string> = {
    live: "Kalshi, live",
    connecting: "Kalshi, connecting",
    degraded: `Kalshi, delayed${from}`,
    offline: `Kalshi, offline${from}`,
    disabled: "Kalshi, not updating",
  };
  return { name: "Market prices", text: `${text[status]} (not forecasts)`, fresh: status === "live" };
}

export function pollsFeed(polls: { fetchedAt: string | null; failed: boolean; on: boolean }): Feed {
  if (!polls.on) return { name: "Polls", text: "not connected", fresh: false };
  if (polls.fetchedAt) return { name: "Polls", text: `VoteHub, read ${dateTimeEt(polls.fetchedAt)}`, fresh: !polls.failed };
  return { name: "Polls", text: polls.failed ? "could not be loaded" : "loading", fresh: false };
}

const certifiedCount = (board: LiveBoard) => [...board.races.values()].filter((race) => race.finalStatus?.status === "CERTIFIED").length;

/**
 * How many races are certified. With none on record we cannot tell "no state has certified" from "nobody has entered it",
 * so it never says 0.
 */
export function certification(state: LiveResultsState): string {
  const why = noBoard(state);
  if (why || state.kind !== "ready") return `Certification ${why ?? "not connected"}`;
  const count = certifiedCount(state.board);
  return count ? `${count} of ${RACES_2026} certified` : "No certifications recorded";
}

export function certificationFeed(state: LiveResultsState): Feed {
  const why = noBoard(state);
  if (why || state.kind !== "ready") return { name: "Certification", text: why ?? "not connected", fresh: false };
  const count = certifiedCount(state.board);
  return { name: "Certification", text: count ? `${count} of ${RACES_2026} races` : "none recorded", fresh: count > 0 };
}

/** Why the numbers on screen are not real, in the API's own terms; null when they are. Never guessed from the build. */
export function testDataNote(state: LiveResultsState): string | null {
  if (state.kind !== "ready") return null;
  if (state.board.isMock) return "Made-up data. These are not election results.";
  if (state.board.isTestData) return "Rehearsal data. These are not election results.";
  return null;
}

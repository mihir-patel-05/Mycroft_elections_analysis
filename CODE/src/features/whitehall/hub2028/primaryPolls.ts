import { useQuery } from "@tanstack/react-query";
import { API_BASE_URL } from "@/lib/apiBase";
import { pollsEnabled } from "@/lib/featureFlags";
import type { PollPopulation } from "@/features/polls/polls";
import { STATE_NAMES } from "@/features/war-room/raceCodes";

/** GET /api/polls/primaries (docs/plans/phase-2c-contracts.md). */
export interface PrimaryPoll {
  id: string;
  pollster: string;
  startDate: string | null;
  endDate: string;
  sampleSize: number | null;
  population: PollPopulation;
  partisan: string | null;
  url: string | null;
  /** As the pollster reported them, highest first. */
  answers: Array<{ choice: string; pct: number }>;
}
export interface PrimarySeries {
  party: "D" | "R";
  /** Null is national. */
  state: string | null;
  total: number;
  /** The newest 10, newest first. */
  polls: PrimaryPoll[];
}
export interface PrimaryPolls {
  cycle: 2028;
  series: PrimarySeries[];
  syncedAt: string | null;
  attribution: { text: string; url: string; licenseUrl: string };
}

/** Why there are no polls: not on this server, switched off or not connected, not synced yet, or a failure worth retrying. */
export type PrimaryPollsProblem = "missing" | "off" | "waiting" | "failed";
export class PrimaryPollsError extends Error {
  constructor(readonly problem: PrimaryPollsProblem) { super(problem); }
}

export function problemOf(status: number, code: unknown): PrimaryPollsProblem {
  if (status === 404) return "missing";
  if (code === "NOT_LOADED") return "waiting";
  if (code === "DISABLED" || code === "NOT_CONFIGURED") return "off";
  return "failed";
}

export const PROBLEM_WORDS: Record<PrimaryPollsProblem, string> = {
  missing: "This server does not have primary polls yet.",
  off: "Polls are not connected on this site.",
  waiting: "Primary polls have not loaded for the first time yet. Check back shortly.",
  failed: "Could not load primary polls.",
};

export async function getPrimaryPolls(signal?: AbortSignal): Promise<PrimaryPolls> {
  const response = await fetch(`${API_BASE_URL}/api/polls/primaries`, { signal });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new PrimaryPollsError(problemOf(response.status, body?.code));
  // A web server with no such route can answer 200 with the app's own page.
  if (!Array.isArray(body?.data?.series)) throw new PrimaryPollsError("failed");
  return body.data as PrimaryPolls;
}

export const PRIMARY_POLLS_KEY = ["polls", "primaries", 2028];
export function usePrimaryPolls() {
  return useQuery<PrimaryPolls, Error>({
    queryKey: PRIMARY_POLLS_KEY,
    enabled: pollsEnabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: (count, error) => !(error instanceof PrimaryPollsError && error.problem !== "failed") && count < 1,
    queryFn: ({ signal }) => getPrimaryPolls(signal),
  });
}

/** "National", or the state's name. */
export const placeLabel = (state: string | null) => (state === null ? "National" : STATE_NAMES[state] ?? state);

/** The places either party has been polled in: national first, then states by name. */
export function polledPlaces(series: PrimarySeries[]): Array<string | null> {
  const states = [...new Set(series.flatMap((item) => (item.state ? [item.state] : [])))];
  return [null, ...states.sort((a, b) => placeLabel(a).localeCompare(placeLabel(b)))];
}

export const seriesFor = (series: PrimarySeries[], party: "D" | "R", state: string | null) =>
  series.find((item) => item.party === party && item.state === state) ?? null;

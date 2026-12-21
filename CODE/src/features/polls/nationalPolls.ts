import { useQuery } from "@tanstack/react-query";
import { nationalPollsEnabled } from "@/lib/featureFlags";
import { getPolls, PollsError, type AverageStatus, type PollPopulation, type PollsSource } from "./polls";

/** Mirrors backend/src/services/polls/national.ts. */
export interface NationalPoll {
  id: string;
  pollster: string;
  startDate: string | null;
  endDate: string;
  sampleSize: number | null;
  population: PollPopulation;
  /** The party a sponsoring committee works for ("DEM", "REP"); such polls are never averaged. */
  partisan: string | null;
  url: string | null;
  inAverage: boolean;
  answers: Array<{ choice: string; pct: number }>;
}

interface Series {
  status: AverageStatus;
  windowDays: number;
  pollsterCount: number;
  newestEndDate: string | null;
  recent: NationalPoll[];
}

export interface ApprovalSeries extends Series {
  subject: string;
  approve: number | null;
  disapprove: number | null;
  /** Approve minus disapprove, in points. */
  net: number | null;
}

export interface FavorabilitySeries extends Series {
  subject: string;
  favorable: number | null;
  unfavorable: number | null;
  /** Favorable minus unfavorable, in points. */
  net: number | null;
}

export interface GenericBallotSeries extends Series {
  dem: number | null;
  rep: number | null;
  /** Democratic minus Republican share, in points. */
  margin: number | null;
}

export interface NationalEnvironment {
  method: string;
  asOf: string;
  /** When these polls were last read from VoteHub. */
  fetchedAt: string;
  approval: ApprovalSeries;
  /** One per person. Missing only from an answer cached before the API sent it. */
  favorability?: FavorabilitySeries[];
  genericBallot: GenericBallotSeries;
  source: Omit<PollsSource, "lastSyncedAt">;
}

/** Presidential approval, favorability and the generic ballot, with our averages. The API syncs from VoteHub every 3 hours. */
export function useNationalPolls() {
  return useQuery<NationalEnvironment, Error>({
    queryKey: ["polls", "national"],
    enabled: nationalPollsEnabled,
    staleTime: 15 * 60_000,
    retry: (count, error) => !(error instanceof PollsError && error.code === "DISABLED") && count < 1,
    queryFn: ({ signal }) => getPolls<NationalEnvironment>("/national", signal),
  });
}

/** Mirrors backend/src/services/polls/votehub-averages.ts: VoteHub's own daily averages, never ours. */
export interface VoteHubTrend {
  key: string;
  measure: "approval" | "favorability" | "generic-ballot";
  subject: string;
  /** What the two numbers of a point are: "approve" and "disapprove", for example. */
  answers: [string, string];
  /** `[YYYY-MM-DD, first, second]` in percent, oldest first. */
  points: Array<[string, number, number]>;
}

export interface VoteHubTrends {
  calculatedBy: "VoteHub";
  series: VoteHubTrend[];
  fetchedAt: string;
  source: Omit<PollsSource, "lastSyncedAt">;
}

/** VoteHub's own averages by day, back to January 2025. A day is added once it is over. Label them as VoteHub's. */
export function useVoteHubTrends() {
  return useQuery<VoteHubTrends, Error>({
    queryKey: ["polls", "national", "trends"],
    enabled: nationalPollsEnabled,
    staleTime: 60 * 60_000,
    retry: (count, error) => !(error instanceof PollsError && error.code !== "UNAVAILABLE") && count < 1,
    queryFn: ({ signal }) => getPolls<VoteHubTrends>("/national/trends", signal),
  });
}

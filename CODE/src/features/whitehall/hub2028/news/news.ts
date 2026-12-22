import { useQuery } from "@tanstack/react-query";
import { news2028Enabled } from "@/lib/featureFlags";
import { getV1, NotThere, type V1Answer } from "../../api/client";
import type { Party } from "../../api/types";

/** GET /api/v1/news/2028. The API's side is backend/src/features/election-news/contracts.ts. */
export interface NewsPerson { key: string; name: string; party: Party }
export type NewsTopic = "campaign" | "polls" | "congress" | "white_house" | "courts" | "money" | "voting" | "results" | "policy" | "other";
export interface NewsStory {
  id: string;
  headline: string;
  outlet: string;
  url: string;
  publishedAt: string;
  /** "about": about the presidential race. "maybe": names someone on the list, without mentioning the race. */
  relation: "about" | "maybe";
  topic: NewsTopic;
  /** Null when nobody has judged it. */
  isOpinion: boolean | null;
  people: NewsPerson[];
  /** Other outlets that ran the story, at most 4. */
  alsoCoveredBy: Array<{ outlet: string; url: string }>;
  /** Every outlet that ran it, this one included. */
  outletCount: number;
}
/** `total` can be more than the stories sent. Newest first. */
export interface NewsSection { total: number; stories: NewsStory[] }
export interface News2028Data {
  cycle: 2028;
  filters: { days: number; person: string | null; topic: NewsTopic | null; aboutOnly: boolean };
  people: NewsPerson[];
  democratic: NewsSection;
  republican: NewsSection;
  /** About both parties, another party, or the race as a whole. */
  overall: NewsSection;
  collection: {
    /** "never": no search has finished yet. "late": the last good one is over 36 hours old, or a newer one failed. */
    state: "never" | "current" | "late";
    lastCheckedAt: string | null;
    nameSearches: { D: number; R: number; O: number } | null;
    perSearch: number | null;
    labelledBy: "code" | "ai" | null;
  };
}

export interface NewsFilters { days: 1 | 7 | 30; person: string | null; topic: NewsTopic | null; aboutOnly: boolean }
export const DEFAULT_FILTERS: NewsFilters = { days: 7, person: null, topic: null, aboutOnly: false };

export function useNews2028(filters: NewsFilters = DEFAULT_FILTERS) {
  const params = { days: String(filters.days), person: filters.person, topic: filters.topic, about: filters.aboutOnly ? "2028" : null };
  return useQuery<V1Answer<News2028Data>, Error>({
    queryKey: ["v1", "/news/2028", params],
    enabled: news2028Enabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: (count, error) => !(error instanceof NotThere) && count < 2,
    queryFn: ({ signal }) => getV1<News2028Data>("/news/2028", params, signal),
  });
}

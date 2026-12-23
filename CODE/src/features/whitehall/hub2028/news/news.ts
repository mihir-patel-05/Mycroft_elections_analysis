import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { timeAgo } from "@/features/news/topStories";
import { news2028Enabled } from "@/lib/featureFlags";
import { getV1, NotThere, type V1Answer } from "../../api/client";
import type { Party } from "../../api/types";
import { asOfEt, dateEt } from "../../format";

/** GET /api/v1/news/2028. The API's side is backend/src/features/election-news/contracts.ts. */
export interface NewsPerson { key: string; name: string; party: Party }
export type NewsTopic = "campaign" | "polls" | "congress" | "white_house" | "courts" | "money" | "voting" | "results" | "policy" | "other";
export interface NewsStory {
  id: string;
  headline: string;
  outlet: string;
  url: string;
  publishedAt: string;
  /**
   * "about": about the presidential race. "maybe": names someone on the list, without mentioning the race, or the code's
   * rules say it is about the race and the AI says it is not.
   */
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
    /**
     * "pending": the server has no Apify settings yet. "never": no search has finished yet. "late": the last good one is
     * over 36 hours old, or a newer one failed.
     */
    state: "pending" | "never" | "current" | "late";
    lastCheckedAt: string | null;
    nameSearches: { D: number; R: number; O: number } | null;
    perSearch: number | null;
    labelledBy: "code" | "ai" | null;
    /** Articles in the chosen days that aren't about the race or political news about someone on the list, or that staff hid. No other filter changes it. */
    leftOut: number;
  };
}

export type NewsDays = 1 | 7 | 30;
export interface NewsFilters { days: NewsDays; person: string | null; topic: NewsTopic | null; aboutOnly: boolean }
export const DEFAULT_FILTERS: NewsFilters = { days: 7, person: null, topic: null, aboutOnly: false };

export function useNews2028(filters: NewsFilters = DEFAULT_FILTERS) {
  const params = { days: String(filters.days), person: filters.person, topic: filters.topic, about: filters.aboutOnly ? "2028" : null };
  return useQuery<V1Answer<News2028Data>, Error>({
    queryKey: ["v1", "/news/2028", params],
    enabled: news2028Enabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    // The old list stays up while a new filter loads.
    placeholderData: keepPreviousData,
    retry: (count, error) => !(error instanceof NotThere) && count < 2,
    queryFn: ({ signal }) => getV1<News2028Data>("/news/2028", params, signal),
  });
}

/**
 * The news source isn't connected yet: the server has news turned off (404), or on without its Apify settings. Not a
 * failure, so the page offers no "Try again".
 */
export const isPendingConnection = ({ data, error }: { data?: V1Answer<News2028Data>; error: unknown }) =>
  error instanceof NotThere || data?.data.collection.state === "pending";

/* ------------------------------------- filters in the address ------------------------------------- */

export const DAY_CHOICES: NewsDays[] = [1, 7, 30];
export const TOPIC_NAMES: Record<NewsTopic, string> = {
  campaign: "Campaigns", polls: "Polls", congress: "Congress", white_house: "White House", courts: "Courts",
  money: "Money", voting: "Voting", results: "Results", policy: "Policy", other: "Other",
};
const isTopic = (value: string | null): value is NewsTopic => value !== null && Object.keys(TOPIC_NAMES).includes(value);
/** The API refuses anything else as a person's key. */
const isPersonKey = (value: string | null) => value !== null && value.length <= 100 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);

/** Anything the API would refuse is read as "not filtered". */
export function filtersFrom(params: URLSearchParams): NewsFilters {
  const person = params.get("person");
  const topic = params.get("topic");
  return {
    days: DAY_CHOICES.find((days) => String(days) === params.get("days")) ?? DEFAULT_FILTERS.days,
    person: isPersonKey(person) ? person : null,
    topic: isTopic(topic) ? topic : null,
    aboutOnly: params.get("about") === "2028",
  };
}

/** The address for these filters. A default is left out, and anything else in the address is kept. */
export function withFilters(params: URLSearchParams, filters: NewsFilters): URLSearchParams {
  const next = new URLSearchParams(params);
  const values = { days: filters.days === DEFAULT_FILTERS.days ? null : String(filters.days), person: filters.person, topic: filters.topic, about: filters.aboutOnly ? "2028" : null };
  for (const [key, value] of Object.entries(values)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}

/* --------------------------------------------- words --------------------------------------------- */

/** The third section's name. "How this list is made" uses it too. */
export const OVERALL_NAME = "Other parties and the race overall";
export const NOT_COLLECTED = "News hasn't been collected yet.";
export const pastDays = (days: number) => (days === 1 ? "past 24 hours" : `past ${days} days`);

/** "No articles about 2028 found for Jane Example under Polls in the past 7 days." The same words for every section. */
export function nothingFound(filters: News2028Data["filters"], personName: string | null, inSection = false): string {
  return [
    `No articles${filters.aboutOnly ? " about 2028" : ""} found`,
    inSection ? "in this section" : null,
    personName ? `for ${personName}` : null,
    filters.topic ? `under ${TOPIC_NAMES[filters.topic]}` : null,
    `in the ${pastDays(filters.days)}.`,
  ].filter(Boolean).join(" ");
}

const storiesIn = (total: number) => `${total} ${total === 1 ? "story" : "stories"}`;
export const storyCount = ({ total, stories }: NewsSection) => (total > stories.length ? `The newest ${stories.length} of ${total} stories` : storiesIn(total));

/** Why newer articles may be missing, or null when the list is current. */
export function lateWords({ state, lastCheckedAt }: News2028Data["collection"]): string | null {
  if (state === "current") return null;
  return lastCheckedAt ? `Last checked ${asOfEt(lastCheckedAt)}. Newer articles may be missing.` : "The last search did not finish. Newer articles may be missing.";
}

const DAY_MS = 86_400_000;
/** "3 hr ago", then the date once a day has passed. */
export const publishedWords = (publishedAt: string, now: number) => (now - Date.parse(publishedAt) < DAY_MS ? timeAgo(publishedAt, now) : dateEt(publishedAt));

const totalOf = (data: News2028Data) => data.democratic.total + data.republican.total + data.overall.total;
export const isEmpty = (data: News2028Data) => totalOf(data) === 0;
export const totalWords = (data: News2028Data) => storiesIn(totalOf(data));

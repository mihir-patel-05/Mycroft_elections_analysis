import { useQuery } from "@tanstack/react-query";
import { API_BASE_URL } from "@/lib/apiBase";
import type {
  CompareData, CountData, ElectionId, ElectionsData, FieldData, Geography, PlaceData, PlaceId, RaceCode, ReplayData,
  ReplayPricesData, ReplayRaceData, ScorecardData, V1Meta,
} from "./types";

export interface V1Answer<T> { data: T; meta: V1Meta }

/** 404: the API has no such place or race, or this API was deployed without these routes. */
export class NotThere extends Error {}

export async function getV1<T>(path: string, params: Record<string, string | null | undefined> = {}, signal?: AbortSignal): Promise<V1Answer<T>> {
  const query = new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();
  const response = await fetch(`${API_BASE_URL}/api/v1${path}${query ? `?${query}` : ""}`, { signal });
  if (response.status === 404) throw new NotThere(path);
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return response.json() as Promise<V1Answer<T>>;
}

const MINUTE = 60_000;

/** The past does not change often: answers are kept for five minutes and not refetched when the window regains focus. */
function useV1<T>(path: string | null, params: Record<string, string | null | undefined> = {}) {
  return useQuery({
    queryKey: ["v1", path, params],
    enabled: path !== null,
    staleTime: 5 * MINUTE,
    refetchOnWindowFocus: false,
    retry: (count, error) => !(error instanceof NotThere) && count < 2,
    queryFn: ({ signal }) => getV1<T>(path!, params, signal),
  });
}

export const useElections = () => useV1<ElectionsData>("/elections");
export const useCompare = (from: ElectionId | null, to: ElectionId | null, geography: Geography, state?: string | null) =>
  useV1<CompareData>(from && to ? "/compare" : null, { from, to, geography, state });
export const usePlace = (id: PlaceId | null) => useV1<PlaceData>(id ? `/places/${encodeURIComponent(id)}` : null);
export const useReplay = (year = 2026) => useV1<ReplayData>(`/replay/${year}`);
export const useReplayPrices = (year = 2026) => useV1<ReplayPricesData>(`/replay/${year}/prices`);
export const useReplayRace = (code: RaceCode | null, year = 2026) => useV1<ReplayRaceData>(code ? `/replay/${year}/races/${encodeURIComponent(code)}` : null);
export const useCount = (office: "senate" | "house", state?: string | null, year = 2026) => useV1<CountData>(`/replay/${year}/count`, { office, state });
export const useScorecard = (year = 2026, cutoff?: string | null) => useV1<ScorecardData>(`/scorecard/${year}`, { cutoff });
export const useField = () => useV1<FieldData>("/field/2028");

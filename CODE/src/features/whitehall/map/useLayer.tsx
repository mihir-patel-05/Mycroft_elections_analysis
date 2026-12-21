import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCensusMap } from "@/features/election-monitor/censusMap";
import { loadCounties } from "@/features/election-monitor/map/geo";
import { houseHolders, useSeatHolders, type SeatHolder } from "@/features/election-monitor/oddsMap";
import { usePastMeta, usePastYear, type HouseYear, type PresidentYear } from "@/features/election-monitor/pastResults";
import { SENATE_RACES_2026 } from "@/features/simulator/midterms/races2026";
import { useLiveResults } from "@/features/war-room/results/useLiveResults";
import type { Geography, PlaceId, SourceNote } from "../api/types";
import { dateTimeEt } from "../format";
import { DEFAULT_CUTOFF } from "../scorecard/params";
import { MarketFeed, StoredPriceFeed, TariffFeed, type MarketData, type StoredPriceData, type TariffData } from "./feeds";
import { censusView, flipView, holderView, leaderView, pastView, racePlaces, resultsView, tariffView } from "./layers";
import { placeName, placeState, type CountyName } from "./places";
import { readLive, readMarket, readMoment, readPrices, storedPrices, type PriceReading, type RaceReading } from "./races";
import type { ExtraLayer, LayerView, MapLayerId, MapMoment } from "./types";

/** Loads what one layer needs, and nothing else, and turns it into a LayerView. */

/** Senators whose seats are on the ballot, from the race list the app already keeps. */
const SENATE_HOLDERS: ReadonlyMap<PlaceId, SeatHolder> = new Map(
  Object.entries(SENATE_RACES_2026).map(([state, race]) => [state, { party: race.holder, name: race.incumbent, retiring: race.open }]),
);
const SENATE_HOLDERS_SOURCE: SourceNote = { name: "Whitehall's list of the 2026 Senate races", url: null, asOf: "2026-10-22", note: "checked against congress-legislators" };
/** The scorecard's own cut-off: the first polls closed at 6:00 PM ET on Nov 3. */
const CUTOFF = Date.parse(DEFAULT_CUTOFF.iso) / 1000;

export interface CountyShapes {
  names: ReadonlyMap<string, CountyName>;
  /** The 2017 shapes, where Connecticut still has counties. The 2024 build has its planning regions. */
  is2017: boolean;
}
export function useCountyShapes(enabled: boolean) {
  return useQuery({
    queryKey: ["whitehall", "county-names"],
    enabled,
    staleTime: Infinity,
    retry: 1,
    queryFn: async (): Promise<CountyShapes> => {
      const names = new Map((await loadCounties()).features.map(({ properties: { fips, name, state } }) => [fips, { name, state }]));
      return { names, is2017: names.has("09001") };
    },
  });
}

export interface LayerRequest {
  layer: string;
  geography: Geography;
  moment?: MapMoment | null;
  extra?: ExtraLayer;
  pastYear: number | null;
  censusMetric: string;
  counties: CountyShapes | undefined;
}
export interface LayerResult {
  view: LayerView | null;
  /** Why there is no view. Null while it loads. */
  problem: string | null;
  retry?: () => void;
  /** Years the Past results layer can show for this geography. */
  years: number[];
  /** Set when the feed is a test or mock one. */
  testData: boolean;
  /** Renders nothing; keeps the feeds this layer needs open. */
  feeds: ReactNode;
}

const RESULT_PROBLEMS = {
  off: "Results are switched off on this site.",
  "not-connected": "No results source is connected.",
  "switched-off": "The results source is switched off.",
  unavailable: "Could not load the results.",
} as const;

export function useLayer({ layer, geography, moment, extra, pastYear, censusMetric, counties }: LayerRequest): LayerResult {
  const name = useCallback((place: PlaceId) => placeName(place, counties?.names), [counties]);
  const id = layer as MapLayerId;
  const races = geography === "county" ? null : geography;
  const needsResults = races !== null && (id === "results" || id === "flip");
  const needsHolders = races === "district" && (id === "holder" || id === "flip");

  // Shared with the header's feed status, so this makes no request of its own.
  const live = useLiveResults();
  const board = live.kind === "ready" ? live.board : null;
  const houseFile = useSeatHolders(needsHolders);
  const holders = useMemo(() => (races === "state" ? SENATE_HOLDERS : houseFile.data ? houseHolders(houseFile.data) : null), [races, houseFile.data]);

  const [market, setMarket] = useState<MarketData | null>(null);
  const [stored, setStored] = useState<StoredPriceData | null>(null);
  const [tariff, setTariff] = useState<TariffData | null>(null);
  const office = races === "district" ? "house" : "senate";
  const livePrices = id === "leader" && races !== null && !moment;
  const marketView = livePrices && market?.view?.office === office ? market.view : null;
  // Kalshi closes its markets after the election; until it has said which are open, wait.
  const marketsClosed = livePrices && market !== null && marketView !== null && marketView.priced === 0 && market.status !== "connecting";

  const past = id === "past";
  const pastMeta = usePastMeta(past);
  const pastOffice = geography === "district" ? ("house" as const) : ("president" as const);
  const officeMeta = pastMeta.data?.offices[pastOffice];
  // Presidential results before 2000 are by state only, so the county map doesn't offer those years.
  const years = useMemo(() => (
    pastOffice === "house" ? officeMeta?.mapYears : geography === "state" ? officeMeta?.years : officeMeta?.countyYears
  ) ?? [], [pastOffice, geography, officeMeta]);
  const year = pastYear !== null && years.includes(pastYear) ? pastYear : years.at(-1) ?? null;
  const pastData = usePastYear<PresidentYear | HouseYear>(pastOffice, past ? year : null);

  const census = useCensusMap(id === "census", geography === "state" ? "states" : geography === "district" ? "districts" : "counties", censusMetric);

  const readings = useMemo((): Map<string, RaceReading> | null => {
    if (!needsResults || !races) return null;
    if (moment) return new Map(racePlaces(races).map(([, code]) => [code, readMoment(moment.results.get(code))]));
    return board && new Map(racePlaces(races).map(([, code]) => [code, readLive(board.races.get(code))]));
  }, [needsResults, races, moment, board]);

  const view = useMemo((): LayerView | null => {
    if (extra && layer === extra.id) return extra.views[geography] ?? null;
    const at = moment?.at ?? null;
    const atIso = at === null ? null : new Date(at * 1000).toISOString();
    if (races && readings) {
      const source: SourceNote = at === null
        ? { name: board!.source.name, url: board!.source.url, asOf: board!.updatedAt, note: "unofficial until certified; calls are its decision desk's, not ours" }
        : { name: "civicAPI results and calls, as stored that night", url: "https://civicapi.org", asOf: atIso };
      if (id === "results") return resultsView({ geography: races, readings, source, name, moment: at });
      return holders && flipView({ geography: races, readings, holders, source, name, moment: at });
    }
    if (id === "leader" && races) {
      const source = (priceType: string, asOf: string | null): SourceNote => ({ name: `Market price (Kalshi, ${priceType})`, url: "https://kalshi.com", asOf, note: "a price is not a forecast" });
      if (moment) {
        const prices = new Map<string, PriceReading>();
        for (const [code, entry] of moment.prices) {
          const reading = readPrices(entry.d, entry.r, entry.hour);
          if (reading) prices.set(code, reading);
        }
        return leaderView({ geography: races, prices, source: source("hourly", atIso), name, moment: at });
      }
      if (marketView && marketView.priced > 0) {
        const prices = new Map<string, PriceReading>();
        for (const race of marketView.races.values()) {
          const reading = readMarket(race);
          if (reading) prices.set(races === "state" ? `${race.code}-SEN` : race.code, reading);
        }
        return leaderView({ geography: races, prices, source: source(marketView.priceType ?? "price", marketView.lastChange), name });
      }
      const answer = marketsClosed ? stored?.data?.data : undefined;
      if (!answer?.available) return null;
      const last = `the last price before the first polls closed, ${dateTimeEt(CUTOFF)}`;
      return leaderView({
        geography: races, prices: storedPrices(answer, CUTOFF), source: source(`hourly, ${answer.priceType.toLowerCase()}`, new Date(CUTOFF * 1000).toISOString()), name,
        asOf: "before the first polls closed", note: `Kalshi has closed these markets. Each race shows ${last}.`,
      });
    }
    if (id === "holder" && races && holders) {
      const source = races === "state" ? SENATE_HOLDERS_SOURCE : { name: houseFile.data!.source, url: "https://github.com/unitedstates/congress-legislators", asOf: houseFile.data!.generatedAt.slice(0, 10) };
      return holderView({ geography: races, holders, source, name });
    }
    if (past && pastData.data && pastMeta.data && pastData.data.year === year && pastData.data.office === pastOffice) {
      return pastView({ geography, data: pastData.data, meta: pastMeta.data, name, stateOf: (place) => placeState(place, counties?.names) });
    }
    if (id === "census" && census.view) return censusView({ geography, data: census.view.data, name });
    if (id === "tariff" && geography === "state" && tariff?.data) return tariffView({ data: tariff.data, name });
    return null;
  }, [extra, layer, geography, moment, races, readings, board, id, holders, houseFile.data, marketView, marketsClosed, stored, past, pastData.data, pastMeta.data, pastOffice, year, census.view, tariff, counties, name]);

  const [problem, retry] = ((): [string | null, (() => void) | undefined] => {
    if (view || (extra && layer === extra.id)) return [view ? null : extra?.unavailable ?? "This layer does not have this geography.", undefined];
    if (needsResults && !moment && live.kind !== "ready" && live.kind !== "loading") return [RESULT_PROBLEMS[live.kind], undefined];
    if (needsHolders && houseFile.isError) return ["Could not load who holds each House seat.", () => void houseFile.refetch()];
    if (livePrices && market?.status === "disabled") return ["Market prices are switched off on this site.", undefined];
    if (marketsClosed) {
      if (stored?.isError) return ["Kalshi has closed these markets, and the stored prices could not be loaded.", () => void stored.refetch()];
      const answer = stored?.data?.data;
      if (answer?.available === false) return [`Kalshi has closed these markets. ${answer.reason}`, undefined];
    }
    if (past && (pastMeta.isError || pastData.isError)) return ["Could not load the past results.", () => void (pastMeta.isError ? pastMeta.refetch() : pastData.refetch())];
    if (id === "census" && census.error) return [(census.error as { notLoaded?: boolean }).notLoaded ? "The Census figures have not been loaded yet." : "Could not load the Census figures.", undefined];
    if (id === "tariff" && tariff?.isError) return ["Could not load the tariff exposure scores.", () => void tariff.refetch()];
    if (id === "tariff" && tariff?.data === null) return ["Tariff exposure has not been scored yet.", undefined];
    return [null, undefined];
  })();

  return {
    view, problem, retry, years,
    testData: needsResults && !moment && Boolean(board?.isTestData || board?.isMock),
    feeds: (
      <>
        {livePrices ? <MarketFeed office={office} onData={setMarket} /> : null}
        {marketsClosed ? <StoredPriceFeed onData={setStored} /> : null}
        {id === "tariff" ? <TariffFeed onData={setTariff} /> : null}
      </>
    ),
  };
}

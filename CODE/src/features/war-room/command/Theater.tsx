import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useSearchParams } from "react-router-dom";
import { dateTimeEt } from "@/features/whitehall/format";
import { CENSUS_METRICS, describeCensus, DEFAULT_CENSUS_METRIC, censusMetricOption, formatCensusValue, useCensusMap } from "@/features/election-monitor/censusMap";
import { districtLabel } from "@/features/election-monitor/constants";
import { featureBounds, loadDistricts, loadStates, type Bounds } from "@/features/election-monitor/map/geo";
import type { MapCallout, MapLabel, MapOverlay, MapTarget, MapView } from "@/features/election-monitor/map/ElectionMap";
import { CALLOUT_STATES, describeOddsRace, HATCH_BACKGROUND, oddsLabels, type OddsView } from "@/features/election-monitor/oddsMap";
import { describeResult } from "@/features/election-monitor/pastResults";
import { districtSelectionPatch, selectedDistricts, toggleItem } from "@/features/election-monitor/selection";
import { usePastResultsView } from "@/features/election-monitor/usePastResultsView";
import type { MapLayer, Readiness } from "@/features/election-monitor/types";
import type { MonitorParams } from "@/features/election-monitor/useMonitorParams";
import { HOUSE_DISTRICT_CODES, HOUSE_SEATS, SENATE_RACE_CODES, SENATE_RACES_2026 } from "@/features/simulator/midterms/races2026";
import { numberFormat } from "@/features/election-monitor/constants";
import { isUncountedUnopposed, leaderOf, progressLabel, resultsBins, resultsFlips, type LiveBoard } from "../results/liveResults";
import { boardOf, useLiveResults } from "../results/useLiveResults";
import { etClock } from "../clock";
import { CLOSE_BELOW, flipCounts, flipOverlay, holderOverlay } from "../holderOverlay";
import { PATHS } from "@/features/whitehall/paths";
import { useMapColors, useTintedMap, type MapColors } from "../mapColors";
import { STATE_NAMES, raceLabel } from "../raceCodes";
import { cents } from "../seatTally";
import { COUNTY_LENSES, LENSES, STATE_ONLY_LENSES, type Lens } from "../theater";
import { exposureBand, ordinal, useTariffExposure, type TariffExposure } from "../costOfLiving/costOfLiving";
import { noPricesText, type Board } from "../useBoard";
// Eager, so the placeholder is sized before the lazy map chunk arrives.
import "@/features/election-monitor/map/electionMap.css";

const ElectionMap = lazy(() => import("@/features/election-monitor/map/ElectionMap"));

const NO_READINESS: Record<string, Readiness> = {};
const LAYERS: Array<{ id: MapLayer; label: string }> = [{ id: "states", label: "States" }, { id: "districts", label: "Districts" }, { id: "counties", label: "Counties" }];
const CLOSEST = 9;

/** The selected race's outline on the map, from the same cached geometry the map loads. */
function useTargetBounds(state: string | null, district: string | null, layer: MapLayer) {
  const [bounds, setBounds] = useState<Bounds | null>(null);
  useEffect(() => {
    let live = true;
    setBounds(null);
    if (!state) return;
    const find = layer === "districts" && district
      ? loadDistricts().then((data) => data.features.find((item) => item.properties.code === `${state}-${district}`))
      : loadStates().then((data) => data.features.find((item) => item.properties.code === state));
    find.then((item) => { if (live && item) setBounds(featureBounds(item)); }).catch(() => {});
    return () => { live = false; };
  }, [state, district, layer]);
  return bounds;
}

/** A yellow frame around the selected race, positioned with map.project() and moved with the map. */
function TargetFrame({ map, bounds, label, frame }: { map: MapLibreMap | null; bounds: Bounds | null; label: string; frame: RefObject<HTMLDivElement> }) {
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useEffect(() => {
    if (!map || !bounds) {
      setBox(null);
      return;
    }
    const place = () => {
      const base = frame.current?.getBoundingClientRect();
      const container = map.getContainer().getBoundingClientRect();
      if (!base) return;
      const nw = map.project([bounds[0][0], bounds[1][1]]);
      const se = map.project([bounds[1][0], bounds[0][1]]);
      const pad = 6;
      let width = Math.abs(se.x - nw.x) + pad * 2;
      let height = Math.abs(se.y - nw.y) + pad * 2;
      let left = Math.min(nw.x, se.x) - pad;
      let top = Math.min(nw.y, se.y) - pad;
      // A small district still gets a readable frame.
      if (width < 28) { left -= (28 - width) / 2; width = 28; }
      if (height < 28) { top -= (28 - height) / 2; height = 28; }
      const offscreen = left > container.width || top > container.height || left + width < 0 || top + height < 0;
      setBox(offscreen ? null : { left: left + container.left - base.left, top: top + container.top - base.top, width, height });
    };
    place();
    map.on("move", place);
    map.on("resize", place);
    return () => {
      map.off("move", place);
      map.off("resize", place);
    };
  }, [map, bounds, frame]);
  if (!box) return null;
  return (
    <div className="wr-target-frame" data-inside={box.top < 64 || undefined} style={box} aria-hidden="true">
      <span className="wr-target-tag">{label}</span>
    </div>
  );
}

function Swatch({ color, hatch, outline }: { color: string; hatch?: boolean; outline?: string }) {
  return <span className="wr-swatch" style={{ background: hatch ? `${HATCH_BACKGROUND}, ${color}` : color, borderColor: outline }} aria-hidden="true" />;
}

const MARGIN_LABELS = ["<1", "1–5", "5–10", "10–20", "20+"];
const SENATE_RESULT_CODES = SENATE_RACE_CODES.map((state) => `${state}-SEN`);
const pct1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Tooltip lines for one race under the Results lens. */
function describeResultRace(board: LiveBoard | null, code: string, kind: string): string[] {
  if (!board) return [kind === "loading" ? "Loading results…" : "No results feed connected"];
  const race = board.races.get(code);
  if (!race) return [`No result from ${board.source.name} yet`];
  const leader = leaderOf(race);
  if (leader && isUncountedUnopposed(race)) return [`Unopposed: ${leader.name} (${leader.partyName ?? "no party"})`, "The state prints no votes for an unopposed race", board.source.name];
  if (!leader) return ["No votes counted yet", `${board.source.name}${race.isTestData ? " · Test data" : ""}`];
  const second = race.candidates.find((candidate) => candidate.id !== leader.id);
  return [
    `${race.winner ? "Called for" : "Leading:"} ${leader.name} (${leader.partyName ?? "no party"}) ${pct1.format(leader.pct)}%`,
    ...(second ? [`${second.name} ${pct1.format(second.pct)}%`] : []),
    race.finalStatus ? `${race.finalStatus.label} · ${numberFormat.format(race.totalVotes)} votes` : `${progressLabel(race, true)} counted · ${numberFormat.format(race.totalVotes)} votes`,
    `${board.source.name} · ${dateTimeEt(race.updatedAt)}${race.isTestData ? " · Test data" : ""}`,
  ];
}

function Legend({ colors, lens, layer, view, house, census, past, results, tariff }: {
  colors: MapColors;
  results: { board: LiveBoard | null; kind: string };
  tariff: { data: TariffExposure | null | undefined; loading: boolean };
  lens: Lens;
  layer: MapLayer;
  view: OddsView | null;
  house: boolean;
  census: { view: ReturnType<typeof useCensusMap>["view"]; metric: string; loading: boolean; error: Error | null };
  past: { year: number | null; loading: boolean; error: boolean; linesMatch: boolean };
}) {
  if (lens === "tariff") {
    if (layer !== "states") return <div className="wr-legend"><span>Tariff exposure is by state. Pick the States layer.</span></div>;
    return (
      <div className="wr-legend">
        <span className="wr-legend-key">Exposure score</span>
        {Object.values(colors.exposure).map((color, i) => <span key={color}><Swatch color={color} />{i * 20}–{i * 20 + 20}</span>)}
        <span><Swatch color={colors.noFigure} />Not scored</span>
        {tariff.loading && <span>Loading…</span>}
        <span className="wr-legend-note">Imports ÷ GDP · China/Mexico/Canada share · manufacturing jobs · diesel · exposure, not a cost</span>
      </div>
    );
  }
  if (lens === "results") {
    const source = results.board?.source.name ?? "Results";
    return (
      <div className="wr-legend">
        <span className="wr-legend-key">Count so far</span>
        <span><Swatch color={colors.results["D-call"]} />D called</span>
        <span>{(["D2", "D1", "D0"] as const).map((bin) => <Swatch key={bin} color={colors.results[bin]} />)}D leads</span>
        <span><Swatch color={colors.results["R-call"]} />R called</span>
        <span>{(["R2", "R1", "R0"] as const).map((bin) => <Swatch key={bin} color={colors.results[bin]} />)}R leads</span>
        <span className="wr-legend-quiet">Lead 10+ · 3–10 · under 3 pts</span>
        <span><Swatch color={colors.results.O0} />Other leads</span>
        <span><Swatch color={colors.tokens["ink-3"]} hatch />Leader ≠ seat holder</span>
        <span><Swatch color={colors.results.no_votes} />No votes yet</span>
        <span><Swatch color={colors.results.no_result} />No result</span>
        {results.board?.isTestData && <strong>Test data, not results</strong>}
        {results.kind === "not-connected" && <span>No results feed connected</span>}
        <span className="wr-legend-note">{source} count and decision desk calls · unofficial</span>
      </div>
    );
  }
  if (lens === "census") {
    const option = censusMetricOption(census.metric);
    return (
      <div className="wr-legend">
        <span className="wr-legend-key">{option.label}</span>
        {census.view?.legend.map((step) => <span key={step.bin}><Swatch color={colors.census[step.bin]} />{step.label}</span>)}
        <span><Swatch color={colors.noFigure} />No figure</span>
        {census.view?.data.nation != null && <span className="wr-legend-quiet">U.S. {formatCensusValue(option.kind, census.view.data.nation)}</span>}
        {census.loading && <span>Loading Census figures…</span>}
        {census.error && <span>Census figures unavailable</span>}
        <span className="wr-legend-note">ACS {census.view?.data.acsYear ?? ""} 5-year · equal-count bins · who lives there, not how it votes</span>
      </div>
    );
  }
  if (lens === "past") {
    return (
      <div className="wr-legend">
        <span className="wr-legend-key">{past.year ?? ""} winner by margin, pts</span>
        <span>{[4, 3, 2, 1, 0].map((i) => <Swatch key={i} color={colors.past[`D${i}`]} />)}D</span>
        <span>{[4, 3, 2, 1, 0].map((i) => <Swatch key={i} color={colors.past[`R${i}`]} />)}R</span>
        <span className="wr-legend-quiet">Shade {MARGIN_LABELS.slice().reverse().join(" · ")}</span>
        <span><Swatch color={colors.past.not_reported} />Not reported</span>
        {past.loading && <span>Loading past results…</span>}
        {past.error && <span>Past results unavailable</span>}
        {house && !past.linesMatch && <span>District lines differ from the map for this year</span>}
        <span className="wr-legend-note">MIT Election Lab · not 2026 results</span>
      </div>
    );
  }
  if (layer === "counties") return <div className="wr-legend"><span>Counties have no 2026 race. Use the Census or Past results lens, or pick States or Districts.</span></div>;
  const counts = lens === "flip" && view ? flipCounts(view) : null;
  return (
    <div className="wr-legend">
      <span className="wr-legend-key">Legend</span>
      {lens === "leader" && (
        <>
          <span>{[3, 2, 1, 0].map((i) => <Swatch key={i} color={colors.odds[`D${i}`]} />)}D leads</span>
          <span>{[3, 2, 1, 0].map((i) => <Swatch key={i} color={colors.odds[`R${i}`]} />)}R leads</span>
          <span className="wr-legend-quiet">Shade ≥90 · 75 · 60 · &lt;60¢</span>
          <span><Swatch color={colors.tokens["ink-3"]} hatch />Leader ≠ seat holder</span>
          <span><Swatch color={colors.odds.no_market} />No market or no price</span>
          {!house && <span><Swatch color={colors.odds.no_race} />No Senate race</span>}
        </>
      )}
      {lens === "holder" && (
        <>
          <span><Swatch color={colors.holder.D} />D-held</span>
          <span><Swatch color={colors.holder.R} />R-held</span>
          <span><Swatch color={colors.holder["D-open"]} /><Swatch color={colors.holder["R-open"]} />{house ? "Vacant, by last holder" : "Open seat, incumbent not running"}</span>
          {house ? <span><Swatch color={colors.holder.unknown} />Holder not loaded</span> : <span><Swatch color={colors.holder.no_race} />No Senate race</span>}
        </>
      )}
      {lens === "flip" && (
        <>
          <span><Swatch color={colors.flip.flip} hatch />Leader ≠ seat holder{counts ? ` · ${counts.flips}` : ""}</span>
          <span><Swatch color={colors.flip.close} />Leader under {CLOSE_BELOW}¢{counts ? ` · ${counts.close}` : ""}</span>
          <span><Swatch color={colors.flip.safe} />Leader {CLOSE_BELOW}¢ or more</span>
          <span><Swatch color={colors.flip.unpriced} />No market or no price</span>
        </>
      )}
      {house && <span><Swatch color="transparent" outline="var(--wr-text)" />Dashed: redrawn for 2026, shapes are 2024 lines</span>}
      <span className="wr-legend-note">Kalshi prices, not forecasts</span>
    </div>
  );
}

export interface TheaterProps {
  params: MonitorParams;
  update: (patch: Partial<MonitorParams>) => void;
  lens: Lens;
  onLens: (lens: Lens) => void;
  onLayer: (layer: MapLayer) => void;
  layer: MapLayer;
  board: Board;
  /** The selected race, or null. */
  target: string | null;
  /** The full-screen map: a taller frame and no closest-races column. */
  full?: boolean;
}

/** The shared MapLibre ElectionMap, coloured by one of the lenses, with the selected race framed. */
export function Theater({ params, update, lens, onLens, onLayer, layer, board, target, full = false }: TheaterProps) {
  const house = layer === "districts";
  const [search, setSearch] = useSearchParams();
  const censusMetric = censusMetricOption(search.get("cmetric") ?? DEFAULT_CENSUS_METRIC).key;
  const census = useCensusMap(lens === "census", layer, censusMetric);
  const requestedYear = Number(search.get("pyear")) || null;
  // Districts show the 2024 House race, the only one held on the lines the map draws; otherwise the presidential vote.
  const past = usePastResultsView(lens === "past", { office: house ? "house" : "president", year: house ? 2024 : requestedYear, metric: "winner", from: null }, layer === "counties");
  const setParam = useCallback((key: string, value: string | null) => setSearch((current) => {
    const next = new URLSearchParams(current);
    if (value === null) next.delete(key);
    else next.set(key, value);
    return next;
  }, { replace: true }), [setSearch]);
  const view = house ? board.house : layer === "states" ? board.senate : null;
  const colors = useMapColors();
  const [map, setMap] = useTintedMap(colors.tokens);
  const frame = useRef<HTMLDivElement>(null);
  const bounds = useTargetBounds(params.state, params.district, layer);

  const pastBins = past.bins;
  const censusBins = census.view?.bins ?? null;
  const results = useLiveResults();
  const resultsBoard = boardOf(results);
  const tariff = useTariffExposure();
  const tariffData = lens === "tariff" ? tariff.data : null;
  const overlay = useMemo<MapOverlay | null>(() => {
    if (lens === "tariff") {
      if (layer !== "states") return null;
      const bins = tariffData ? new Map(tariffData.states.flatMap((row) => (row.score === null ? [] : [[row.state, `T${exposureBand(row.score)}`] as const]))) : null;
      return { bins, colors: colors.exposure, fallback: colors.noFigure };
    }
    if (lens === "results") {
      if (layer === "counties") return null;
      const office = house ? "house" : "senate";
      const codes = house ? HOUSE_DISTRICT_CODES : SENATE_RESULT_CODES;
      const holderOf = (code: string) => (house ? board.holders?.get(code)?.party ?? null : SENATE_RACES_2026[code.slice(0, 2)]?.holder ?? null);
      const letter = (party: string | null) => (party === "D" || party === "R" ? party : party ? "I" : null);
      return {
        bins: resultsBoard || results.kind !== "loading" ? resultsBins(resultsBoard, office, codes) : null,
        colors: colors.results, fallback: house ? colors.results.no_result : colors.odds.no_race, redistricting: house,
        hatch: resultsFlips(resultsBoard, office, codes, (code) => letter(holderOf(code))),
      };
    }
    if (lens === "census") return { bins: censusBins, colors: colors.census, fallback: colors.noFigure };
    if (lens === "past") return { bins: pastBins, colors: colors.past, fallback: colors.past.not_reported };
    if (layer === "counties") return null;
    if (lens === "holder") return holderOverlay(house ? "house" : "senate", board.holders, colors.holder);
    if (lens === "flip") return flipOverlay(view, colors.flip);
    return { bins: view?.bins ?? null, colors: colors.odds, fallback: colors.odds.no_market, redistricting: true, hatch: view?.flips };
  }, [layer, lens, house, board.holders, view, censusBins, pastBins, resultsBoard, results.kind, tariffData, colors]);

  // Senate prices label each state; the small Northeast states are listed beside the map, as on the monitor.
  const senateLabels = useMemo(() => {
    if (layer !== "states" || lens !== "leader" || !view) return null;
    const all = oddsLabels(view).map((item) => {
      const fill = colors.odds[view.races.get(item.code)!.bin];
      return { ...item, fill, ink: colors.textOn(fill) };
    });
    const labels: MapLabel[] = all.filter((item) => !CALLOUT_STATES.includes(item.code))
      .map((item) => ({ code: item.code, text: item.price ? `${item.code}\n${item.price.replace("%", "¢")}` : item.code, ink: item.ink }));
    const callouts: MapCallout[] = CALLOUT_STATES.flatMap((code) => {
      const item = all.find((label) => label.code === code);
      return item ? [{ code, text: item.price.replace("%", "¢"), ink: item.ink, background: item.hatch ? `${HATCH_BACKGROUND}, ${item.fill}` : item.fill }] : [];
    });
    return { labels, callouts };
  }, [layer, lens, view, colors]);

  const describe = useCallback((item: MapTarget) => {
    const isHouse = item.kind === "district";
    const code = item.kind === "county" ? item.fips : isHouse ? `${item.state}-${item.district}` : item.state;
    const title = item.kind === "county" ? `${item.name}, ${item.state}` : isHouse ? districtLabel(item.state, item.district) : STATE_NAMES[item.state] ?? item.state;
    if (lens === "census") return { title, lines: describeCensus(census.view, code, census.isLoading) };
    if (lens === "past") {
      if (!past.lookup || past.year === null || !past.data) return { title, lines: [past.error ? "Past results unavailable" : "Loading past results…"] };
      const level: MapLayer = item.kind === "county" ? "counties" : isHouse ? "districts" : "states";
      return { title, lines: [`${past.year} ${past.data.office === "president" ? "presidential" : "House"}`, ...describeResult(past.lookup.result(code, level), past.data.office, past.year)] };
    }
    if (item.kind === "county") return { title, lines: ["No 2026 race by county · try the Census or Past results lens"] };
    if (lens === "tariff") {
      const row = tariffData?.states.find((state) => state.state === item.state);
      if (!tariffData) return { title, lines: ["Loading tariff exposure…"] };
      if (!row || row.score === null) return { title, lines: ["Not scored: fewer than 3 of the 4 measures"] };
      const scored = tariffData.states.filter((state) => state.score !== null).length;
      return { title, lines: [`Exposure ${row.score.toFixed(0)} / 100 · ${ordinal(row.rank!)} of ${scored}`, `${row.partsUsed} of 4 measures · exposure, not a measured cost`] };
    }
    if (lens === "results") {
      if (!isHouse && !SENATE_RACES_2026[item.state]) return { title, lines: ["No Senate race in 2026"] };
      return { title, lines: describeResultRace(resultsBoard, isHouse ? code : `${code}-SEN`, results.kind) };
    }
    const source = isHouse ? board.house : board.senate;
    if (!source) return { title, lines: [noPricesText(board.status)] };
    return { title, lines: [`2026 ${isHouse ? "House" : "Senate"} · Kalshi`, ...describeOddsRace(source.races.get(code), isHouse ? "house" : "senate")] };
  }, [board.house, board.senate, board.status, lens, census.view, census.isLoading, past.lookup, past.year, past.data, past.error, resultsBoard, results.kind, tariffData]);

  const selectState = useCallback((code: string | null) => update({ state: code, district: null, districts: [], counties: [], contest: null }), [update]);
  const selectDistrict = useCallback((state: string, district: string, additive: boolean) => {
    if (state !== params.state) return update({ state, district, districts: [], counties: [], contest: null });
    const next = additive ? toggleItem(selectedDistricts(params), district) : [district];
    update({ ...districtSelectionPatch(next, params.district), contest: null });
  }, [params, update]);
  const selectCounty = useCallback((state: string, fips: string, additive: boolean) => {
    if (state !== params.state) return update({ state, district: null, districts: [], counties: [fips], contest: null });
    update({ counties: additive ? toggleItem(params.counties, fips) : [fips] });
  }, [params, update]);
  // MapLibre can report one last camera move while the page is torn down (its resize observer sees the container
  // go). By then the address belongs to the next page, and writing the camera would navigate back to this one.
  const onViewChange = useCallback((next: MapView) => {
    if (window.location.pathname === PATHS.home) update({ view: next });
  }, [update]);

  const closest = view && !full && (lens === "leader" || lens === "holder" || lens === "flip")
    ? [...view.races.values()].filter((race) => race.leader && race.bin !== "no_race").sort((a, b) => a.leader!.price - b.leader!.price || a.code.localeCompare(b.code)).slice(0, CLOSEST)
    : [];
  const tag = lens === "tariff" ? "Tariff exposure · Census · BEA · BLS · EIA" : lens === "results"
    ? `${resultsBoard?.source.name ?? "Results"} count · ${house ? `House ${HOUSE_SEATS} seats` : `Senate ${SENATE_RACE_CODES.length} races`}${resultsBoard?.isTestData ? " · Test data" : ""}`
    : lens === "census" || lens === "past"
    ? `${lens === "census" ? "Census ACS 5-year" : "MIT Election Lab"} · ${layer}`
    : house
    ? `U.S. House 2026 · ${HOUSE_SEATS} seats${view ? ` · ${view.priced} priced` : ""}`
    : layer === "states" ? `U.S. Senate 2026 · ${SENATE_RACE_CODES.length} races` : "Counties";
  const lensInfo = LENSES.find((item) => item.id === lens)!;
  const lensDisabled = (id: Lens) => (layer === "counties" && !COUNTY_LENSES.includes(id)) || (layer !== "states" && STATE_ONLY_LENSES.includes(id));
  const heading = lens === "census"
    ? `${censusMetricOption(censusMetric).label} by ${layer === "counties" ? "county" : house ? "district" : "state"}`
    : layer === "counties" ? lensInfo.counties ?? "Counties" : house ? lensInfo.house : lensInfo.senate;
  const lastTick = [board.senate?.lastChange, board.house?.lastChange].filter((at): at is string => Boolean(at)).sort().pop();

  return (
    <section id="theater" className="wr-panel wr-theater" data-full={full || undefined} aria-labelledby="wr-theater-title">
      <div className="wr-theater-head">
        <div>
          <div className="wr-eyebrow">{tag}</div>
          <h2 id="wr-theater-title" className="wr-section-title">{heading}</h2>
        </div>
        <div className="wr-theater-controls">
          {lens === "census" && (
            <label className="wr-select">
              <span className="wr-sr-only">Color the map by</span>
              <select value={censusMetric} onChange={(event) => setParam("cmetric", event.target.value === DEFAULT_CENSUS_METRIC ? null : event.target.value)}>
                {[...new Set(CENSUS_METRICS.map((item) => item.group))].map((group) => (
                  <optgroup key={group} label={group}>
                    {CENSUS_METRICS.filter((item) => item.group === group).map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
          )}
          {lens === "past" && !house && past.years.length > 0 && (
            <label className="wr-select">
              <span className="wr-sr-only">Presidential election year</span>
              <select value={past.year ?? ""} onChange={(event) => setParam("pyear", event.target.value)}>
                {[...past.years].reverse().map((year) => <option key={year} value={year}>{year} president</option>)}
              </select>
            </label>
          )}
          <div className="wr-seg" role="group" aria-label="Map lens">
            {LENSES.map((item) => (
              <button key={item.id} type="button" aria-pressed={item.id === lens} disabled={lensDisabled(item.id)} onClick={() => onLens(item.id)}>{item.label}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="wr-theater-body">
        <div className="wr-map-wrap" ref={frame}>
          <Suspense fallback={<div className="em-map-frame"><div className="em-map-loading" /></div>}>
            <ElectionMap
              layer={layer}
              theme={colors.theme}
              overlay={overlay}
              labels={senateLabels?.labels ?? null}
              callouts={params.state ? null : senateLabels?.callouts ?? null}
              readiness={NO_READINESS}
              selectedState={params.state}
              selectedDistrict={params.district}
              selectedDistricts={selectedDistricts(params)}
              selectedCounties={params.counties}
              initialView={params.view}
              describe={describe}
              onSelectState={selectState}
              onSelectDistrict={selectDistrict}
              onSelectCounty={selectCounty}
              onViewChange={onViewChange}
              onMap={setMap}
            />
          </Suspense>
          {target && <TargetFrame map={map} bounds={bounds} label={raceLabel(target)} frame={frame} />}
          <div className="wr-map-layers wr-seg" role="group" aria-label="Map layer">
            {LAYERS.map((item) => <button key={item.id} type="button" aria-pressed={item.id === layer} onClick={() => onLayer(item.id)}>{item.label}</button>)}
          </div>
        </div>
        {closest.length > 0 && (
          <div className="wr-closest" role="group" aria-label={`Closest ${house ? "House" : "Senate"} races`}>
            <div className="wr-closest-head">Closest by price</div>
            {closest.map((race) => {
              const code = house ? race.code : `${race.code}-SEN`;
              const selected = house ? params.state === race.code.slice(0, 2) && params.district === race.code.slice(3) : params.state === race.code;
              return (
                <button key={race.code} type="button" aria-pressed={selected}
                  aria-label={`${raceLabel(code)}: ${race.leader!.market.outcome} leads at ${cents(race.leader!.price)}. Select it`}
                  onClick={() => (house ? update({ state: race.code.slice(0, 2), district: race.code.slice(3), districts: [], counties: [], contest: null }) : selectState(race.code))}>
                  <Swatch color={colors.odds[race.bin] ?? colors.odds.no_market} hatch={race.flip} />
                  <strong>{raceLabel(code)}</strong>
                  <span>{race.leader!.party === "O" ? "I" : race.leader!.party} {cents(race.leader!.price)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <Legend colors={colors} lens={lens} layer={layer} view={view} house={house} results={{ board: resultsBoard, kind: results.kind }} tariff={{ data: tariffData, loading: tariff.isLoading }}
        census={{ view: census.view, metric: censusMetric, loading: census.isLoading, error: census.error }}
        past={{ year: past.year, loading: past.loading, error: past.error, linesMatch: past.houseLinesMatch }} />
      <div className="wr-theater-foot">
        <span>Layer: {layer} · Source: {lens === "tariff" ? "Census · BEA · BLS via FRED · EIA" : lens === "results" ? `${resultsBoard?.source.name ?? "results feed"}${resultsBoard ? ` · as of ${dateTimeEt(resultsBoard.updatedAt)}` : ""}` : lens === "census" ? "Census ACS" : lens === "past" ? "MIT Election Lab" : `Kalshi ${board.status === "live" ? "live" : board.status}${view?.priceType ? ` · ${view.priceType}` : ""}`}</span>
        <span>Selected: {target ? raceLabel(target) : params.state ?? "none"} · Last price change {lastTick ? `${etClock(Date.parse(lastTick))} ET` : "—"}</span>
      </div>
    </section>
  );
}


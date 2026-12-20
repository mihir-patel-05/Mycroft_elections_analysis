import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { CENSUS_METRICS, DEFAULT_CENSUS_METRIC } from "@/features/election-monitor/censusMap";
import { REDISTRICTED_STATES } from "@/features/election-monitor/map/redistricting";
import { costOfLivingEnabled, demographicsEnabled, liveResultsEnabled, pastResultsEnabled } from "@/lib/featureFlags";
import type { Geography, PlaceId } from "../api/types";
import { placeKind, placePath, racePath } from "../paths";
import { useTheme } from "../theme";
import { Chip, SourceLine } from "../ui/parts";
import { layerGap } from "./layers";
import { Legend } from "./Legend";
import type { MapControls, ShapeState } from "./MapCanvas";
import { PlacePicker } from "./PlacePicker";
import { GEOGRAPHY_LABELS, placeName, placeTag, raceOf, stateName } from "./places";
import { MAP_LAYER_LABELS, type ExtraLayer, type MapLayerId, type PlaceText, type WhitehallMapProps } from "./types";
import { useCountyShapes, useLayer } from "./useLayer";
import "./map.css";

/** MapLibre is in this chunk, so a page without a map never downloads it. */
const MapCanvas = lazy(() => import("./MapCanvas"));

const ALL_LAYERS = Object.keys(MAP_LAYER_LABELS) as MapLayerId[];
const ALL_GEOGRAPHIES: Geography[] = ["state", "district", "county"];
const NO_PLACES: PlaceId[] = [];
const REDRAWN_NAMES = [...REDISTRICTED_STATES].map(stateName).sort().join(", ").replace(/, ([^,]+)$/, " and $1");

/** Layers whose feature is switched off in this build are left out, as on the old map. */
const isOn = (layer: MapLayerId, replaying: boolean) =>
  layer === "results" ? liveResultsEnabled || replaying : layer === "past" ? pastResultsEnabled : layer === "census" ? demographicsEnabled : layer === "tariff" ? costOfLivingEnabled : true;

interface Tab { id: string; label: string; gap: string | null }
function tabsFor(layers: MapLayerId[], extra: ExtraLayer | undefined, geography: Geography, replaying: boolean): Tab[] {
  return [
    ...(extra ? [{ id: extra.id, label: extra.label, gap: extra.views[geography] ? null : extra.unavailable ?? `${extra.label} is not available by ${geography}.` }] : []),
    ...layers.filter((id) => isOn(id, replaying)).map((id) => ({ id, label: MAP_LAYER_LABELS[id], gap: layerGap(id, geography) })),
  ];
}
/** The layer drawn: the one asked for, or the nearest one this geography has. */
function drawnLayer(tabs: Tab[], asked: string): Tab | undefined {
  const open = tabs.filter((tab) => !tab.gap);
  return open.find((tab) => tab.id === asked) ?? open.find((tab) => tab.id === "results") ?? open.find((tab) => tab.id === "past") ?? open[0];
}

/** The one map every Whitehall screen uses (F-17). See specs/004-whitehall-map/spec.md. */
export function WhitehallMap(props: WhitehallMapProps) {
  const {
    layer, onLayer, geography, onGeography, selected, onSelect, extra, moment, layers = ALL_LAYERS, focus = null, geographies = ALL_GEOGRAPHIES,
    height = 460, actions, alsoSelected = NO_PLACES, mark = null, view: camera = null, onView,
  } = props;
  const theme = useTheme();
  const id = useId();
  const [ownYear, setOwnYear] = useState<number | null>(null);
  const [ownMetric, setOwnMetric] = useState(DEFAULT_CENSUS_METRIC);
  const pastYear = props.pastYear === undefined ? ownYear : props.pastYear;
  const censusMetric = props.censusMetric ?? ownMetric;

  const tabs = tabsFor(layers, extra, geography, Boolean(moment));
  const asked = tabs.find((tab) => tab.id === layer);
  const drawn = drawnLayer(tabs, layer);
  const onCounties = geography === "county" || [selected, mark].some((place) => /^\d/.test(place ?? ""));
  const counties = useCountyShapes(onCounties).data;
  const { view, problem, retry, years, testData, feeds } = useLayer({ layer: drawn?.id ?? "", geography, moment, extra, pastYear, censusMetric, counties });

  // A selection outlives a change of geography. A layer by state says nothing about a district, so it is not asked.
  const describe = useCallback((place: PlaceId): PlaceText => {
    const kind = placeKind(place);
    if (view && kind === geography) return view.describe(place);
    return { title: placeName(place, counties?.names), lines: view && kind ? [`This map is by ${geography}. Switch to ${GEOGRAPHY_LABELS[kind]} for its figures.`] : [] };
  }, [view, geography, counties]);

  /* ---- the canvas ---- */
  const [shapes, setShapes] = useState<{ shapes: ShapeState; basemap: boolean }>({ shapes: "loading", basemap: true });
  const controls = useRef<MapControls | null>(null);
  const onControls = useCallback((next: MapControls) => { controls.current = next; }, []);
  // One string stands for each list, so the canvas redraws rings only when they change and not on every moment.
  const ringKey = [...new Set([selected, mark, ...alsoSelected].filter(Boolean))].join(",");
  const rings = useMemo(() => (ringKey ? ringKey.split(",") : NO_PLACES), [ringKey]);
  const tagKey = JSON.stringify([...new Set([selected, mark])].flatMap((place) => (place ? [{ place, text: describe(place).tag ?? placeTag(place, counties?.names) }] : [])));
  const tags = useMemo(() => JSON.parse(tagKey) as Array<{ place: PlaceId; text: string }>, [tagKey]);
  const keepView = useCallback((next: typeof camera) => onView?.(next), [onView]);

  /* ---- the tooltip follows the pointer without a render for each move ---- */
  const tip = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<PlaceId | null>(null);
  const onHover = useCallback((place: PlaceId | null, x: number, y: number) => {
    setHovered(place);
    const frame = tip.current?.parentElement;
    if (!tip.current || !frame || !place) return;
    const left = x > frame.clientWidth / 2, top = y > frame.clientHeight / 2;
    Object.assign(tip.current.style, {
      left: left ? "auto" : `${x + 14}px`, right: left ? `${frame.clientWidth - x + 14}px` : "auto",
      top: top ? "auto" : `${y + 14}px`, bottom: top ? `${frame.clientHeight - y + 14}px` : "auto",
    });
  }, []);
  const tipText = hovered ? describe(hovered) : null;

  /* ---- the readout ---- */
  const read = selected ?? mark;
  const readText = read ? describe(read) : null;
  const race = read ? raceOf(read) : null;
  // Only a new selection is announced. The readout itself is not live, or a replay would talk without stopping.
  const [announced, setAnnounced] = useState("");
  const last = useRef(selected);
  const words = useRef("");
  useEffect(() => { words.current = readText ? [readText.title, ...readText.lines].join(". ") : ""; });
  useEffect(() => {
    if (last.current === selected) return;
    last.current = selected;
    setAnnounced(selected ? words.current : "Selection cleared");
  }, [selected]);

  const heading = view?.heading ?? drawn?.label ?? "Map";
  const moved = asked && drawn && asked.id !== drawn.id ? `${asked.gap} Showing ${drawn.label} instead.` : null;
  const gaps = [...new Set(tabs.flatMap((tab) => (tab.gap ? [tab.gap] : [])))];
  const cover = shapes.shapes === "no-webgl" ? "This browser can't draw the map. Pick a place from the list below for the same figures."
    : shapes.shapes === "failed" ? "The map's shapes did not load."
      : problem ?? (!view ? `Loading ${drawn?.label ?? "the map"}…` : shapes.shapes === "loading" ? "Loading the map…" : null);
  const again = shapes.shapes === "failed" ? () => controls.current?.retry() : retry;

  return (
    <section className="mp" aria-labelledby={`${id}-h`}>
      {feeds}
      <div className="mp-h">
        <h2 className="h2" id={`${id}-h`}>{heading}</h2>
        <div className="row">
          {testData ? <Chip kind="dash">Test data, not real results</Chip> : null}
          {drawn?.id === "past" && years.length > 1 ? (
            <label className="row small">Year
              <select className="sel" value={pastYear !== null && years.includes(pastYear) ? pastYear : years.at(-1)} onChange={(event) => (props.onPastYear ?? setOwnYear)(Number(event.target.value))}>
                {[...years].reverse().map((year) => <option key={year} value={year}>{year}</option>)}
              </select>
            </label>
          ) : null}
          {drawn?.id === "census" ? (
            <label className="row small">Measure
              <select className="sel" value={censusMetric} onChange={(event) => (props.onCensusMetric ?? setOwnMetric)(event.target.value)}>
                {[...new Set(CENSUS_METRICS.map((metric) => metric.group))].map((group) => (
                  <optgroup key={group} label={group}>
                    {CENSUS_METRICS.filter((metric) => metric.group === group).map((metric) => <option key={metric.key} value={metric.key}>{metric.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
          ) : null}
          {actions}
        </div>
      </div>

      <div className="mp-tabs" role="group" aria-label="Map layer">
        {tabs.map((tab, index) => (
          <button key={tab.id} type="button" aria-pressed={tab.id === drawn?.id} aria-disabled={tab.gap ? true : undefined} aria-describedby={tab.gap ? `${id}-gap-${index}` : undefined}
            title={tab.gap ?? undefined} onClick={() => { if (!tab.gap) onLayer(tab.id); }}>
            {tab.label}
            {tab.gap ? <span id={`${id}-gap-${index}`} hidden>{tab.gap}</span> : null}
          </button>
        ))}
      </div>

      <div className="mp-frame" style={{ "--mp-h": `${height}px` } as CSSProperties}>
        {geographies.length > 1 ? (
          <div className="mp-geo seg" role="group" aria-label="Map by">
            {geographies.map((item) => (
              <button key={item} type="button" className="btn sm" aria-pressed={item === geography} onClick={() => onGeography(item)}>{GEOGRAPHY_LABELS[item]}</button>
            ))}
          </div>
        ) : null}
        <div className="mp-zoom" role="group" aria-label="Zoom">
          <button type="button" className="btn" aria-label="Zoom in" onClick={() => controls.current?.zoom(1)}>+</button>
          <button type="button" className="btn" aria-label="Zoom out" onClick={() => controls.current?.zoom(-1)}>−</button>
          <button type="button" className="btn" aria-label="Back to the starting view" title="Back to the starting view" onClick={() => controls.current?.reset()}>⌂</button>
        </div>
        <div className="mp-jump seg" role="group" aria-label="Jump to">
          {([["48", "Lower 48 states"], ["AK", "Alaska"], ["HI", "Hawaii"]] as const).map(([to, label]) => (
            <button key={to} type="button" className="btn sm" aria-label={label} title={label} onClick={() => controls.current?.jump(to)}>{to}</button>
          ))}
        </div>
        <Suspense fallback={null}>
          <MapCanvas theme={theme} geography={geography} view={view} rings={rings} tags={tags} focus={focus} camera={camera} label={`Map. ${heading}`} describedBy={`${id}-how`}
            onPick={onSelect} onHover={onHover} onCamera={keepView} onControls={onControls} onState={setShapes} />
        </Suspense>
        <p className="mp-base">
          {shapes.basemap
            ? <>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors © <a href="https://carto.com/about-carto/" target="_blank" rel="noreferrer">CARTO</a></>
            : "The background map did not load. The shapes and figures are not affected."}
        </p>
        <div ref={tip} className={`mp-tip${tipText ? " on" : ""}`} aria-hidden="true">
          {tipText ? <><strong>{tipText.title}</strong>{tipText.lines.map((line) => <div key={line}>{line}</div>)}</> : null}
        </div>
        {cover ? (
          <div className="mp-cover nodata" role={problem || shapes.shapes === "failed" ? "alert" : "status"}>
            {cover} {again ? <button type="button" className="lnk" onClick={again}>Try again</button> : null}
          </div>
        ) : null}
      </div>

      <div className="mp-foot">
        <p id={`${id}-how`} className="wh-sr">Arrow keys move the map and the plus and minus keys zoom. To pick a place, use the lists under the map. The same figures are under the map as text.</p>
        {view ? <Legend items={view.legend} /> : null}
        {moved ? <p className="small mp-note">{moved}</p> : null}
        {view?.notes?.map((note) => <p key={note} className="small mp-note">{note}</p>)}
        {view?.redrawn ? (
          <p className="small mp-note"><Chip kind="dash">2024 district lines</Chip> {REDRAWN_NAMES} drew new districts for 2026. The Census Bureau has not published those shapes, so in the dashed states the figures are for the 2026 districts and the outlines are 2024's.</p>
        ) : null}
        {geography === "county" && counties?.is2017 ? (
          <p className="small mp-note"><Chip kind="dash">2017 county shapes</Chip> Connecticut is drawn with its eight former counties. Its Census figures have been reported by planning region since 2022.</p>
        ) : null}
        {gaps.filter((gap) => gap !== asked?.gap).map((gap) => <p key={gap} className="small mp-note">{gap}</p>)}

        <PlacePicker geography={geography} selected={selected} onSelect={(place) => onSelect(place)} counties={counties?.names} />
        {read && readText ? (
          <div className="mp-sel">
            <Chip kind="mk">{readText.tag ?? placeTag(read, counties?.names)}</Chip>
            <strong>{readText.title}</strong>
            {readText.lines.map((line) => <span key={line}>{line}</span>)}
            {race ? <Link to={racePath(race)}>Race page</Link> : null}
            {read === "DC-00" ? null : <Link to={placePath(read)}>Place profile</Link>}
            {selected ? <button type="button" className="lnk" onClick={() => onSelect(null)}>Clear</button> : null}
          </div>
        ) : null}
        <p className="wh-sr" aria-live="polite">{announced}</p>
        {view ? <SourceLine sources={[view.source]} /> : null}
      </div>
    </section>
  );
}

import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReplayPrices, type V1Answer } from "../api/client";
import type { PlaceId, RaceCode, ReplayPricesData } from "../api/types";
import { placeKind } from "../paths";
import { Chip, Pane, SourceLine } from "../ui/parts";
import { writeAddress, type ReplayAddress } from "./address";
import { buildAxis, frameOf } from "./axis";
import { CallLog } from "./CallLog";
import { ClosestRaces } from "./ClosestRaces";
import { CountPane } from "./CountPane";
import { buildIndex, indexPrices, momentAt, raceIn, type ReplayNight as Night } from "./engine";
import { toMapMoment } from "./mapMoment";
import { RacePane } from "./RacePane";
import { SeatCounts } from "./SeatCounts";
import { TransportBar, TransportNotes } from "./TransportBar";
import { usePaced } from "./usePaced";
import { useTransport } from "./useTransport";

// The map brings MapLibre with it, so it loads after the controls and the seats are on screen.
const WhitehallMap = lazy(() => import("../map/WhitehallMap").then((module) => ({ default: module.WhitehallMap })));
const MapPane = memo(WhitehallMap);

interface PriceRead { answer: V1Answer<ReplayPricesData> | undefined; failed: boolean }
/** Mounted once the night is drawn, so prices never hold it up. */
function LoadPrices({ year, onRead }: { year: number; onRead: (read: PriceRead) => void }) {
  const { data, isError } = useReplayPrices(year);
  useEffect(() => onRead({ answer: data, failed: isError }), [data, isError, onRead]);
  return null;
}

const WRITE_EVERY = 1000;

export function ReplayNight({ answer, night, address, patch }: {
  answer: V1Answer<unknown>;
  night: Night;
  address: ReplayAddress;
  /** Changes the address in place, without a new history entry. */
  patch: (change: Partial<ReplayAddress>) => void;
}) {
  const index = useMemo(() => buildIndex(night), [night]);
  const axis = useMemo(() => buildAxis(night.frames), [night]);
  const last = night.frames.length - 1;
  const transport = useTransport(index, axis, () => (address.at === null ? last : frameOf(night.frames, address.at)));
  const { frame, playing, seek } = transport;
  const at = night.frames[Math.min(frame, last)];
  const moment = useMemo(() => momentAt(index, at), [index, at]);
  // The clock and slider follow the pointer at once. The panes follow together, less often if the device is slow.
  const shown = usePaced(moment);

  /* The moment goes into the address after it is on screen, at most once a second. */
  const written = useRef(at);
  const wroteAt = useRef(0);
  useEffect(() => {
    if (at === written.current) return;
    const wait = playing ? Math.max(0, WRITE_EVERY - (performance.now() - wroteAt.current)) : 300;
    const timer = setTimeout(() => {
      written.current = at;
      wroteAt.current = performance.now();
      patch({ at });
    }, wait);
    return () => clearTimeout(timer);
  }, [at, playing, patch]);
  /* A link or the back button changed the address, not us. */
  const linked = useRef(address.at);
  useEffect(() => {
    if (address.at === linked.current) return;
    linked.current = address.at;
    if (address.at === written.current) return;
    const next = address.at === null ? last : frameOf(night.frames, address.at);
    written.current = night.frames[next];
    seek(next);
  }, [address.at, last, night, seek]);

  const [priceRead, setPriceRead] = useState<PriceRead | null>(null);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 0);
    return () => clearTimeout(timer);
  }, []);
  const priceData = priceRead?.answer?.data;
  const prices = useMemo(() => (priceData?.available ? indexPrices(priceData) : null), [priceData]);
  const priceState = prices ? null : priceRead?.failed ? "Market prices could not be loaded." : priceData?.available === false ? priceData.reason : "Loading market prices…";
  const mapMoment = useMemo(() => toMapMoment(shown, prices), [shown, prices]);

  /* A place with no 2026 race can still be selected on the map: a county, or a state with no Senate race. */
  const [place, setPlace] = useState<PlaceId | null>(null);
  const race = raceIn(index, shown, address.race);
  const selected = !race ? place
    : race.contest.office === "senate" ? (address.geography === "state" ? race.contest.state : place)
      : address.geography === "district" ? race.code : place;
  const onMapSelect = useCallback((id: PlaceId | null) => {
    const kind = id === null ? null : placeKind(id);
    const code = kind === "state" ? `${id}-SEN` : kind === "district" ? id : null;
    setPlace(id);
    patch({ race: code && index.byCode.has(code) ? code : null });
  }, [index, patch]);
  const onPick = useCallback((code: RaceCode) => {
    setPlace(null);
    patch({ race: code, geography: code.endsWith("-SEN") ? "state" : "district" });
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("race")?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  }, [patch]);
  const onClear = useCallback(() => { setPlace(null); patch({ race: null }); }, [patch]);
  const onLayer = useCallback((lens: string) => patch({ lens: lens as ReplayAddress["lens"] }), [patch]);
  const onGeography = useCallback((geography: ReplayAddress["geography"]) => { setPlace(null); patch({ geography }); }, [patch]);
  const onCount = useCallback((count: ReplayAddress["count"]) => patch({ count }), [patch]);
  const link = useCallback(() => {
    const query = writeAddress(new URLSearchParams(window.location.search), { at });
    return `${window.location.origin}${window.location.pathname}?${query}`;
  }, [at]);

  const states = useMemo(() => {
    const of = (office: "senate" | "house") => [...new Set(night.contests.filter((contest) => contest.office === office).map((contest) => contest.state))].sort();
    return { senate: of("senate"), house: of("house") };
  }, [night]);
  const { sources, limitations, isMockData } = answer.meta;

  return (
    <div className="rp">
      {settled ? <LoadPrices year={night.year} onRead={setPriceRead} /> : null}
      {isMockData ? <p><Chip kind="mk">Mock data</Chip> <span className="small">These results are invented for testing. They are not real.</span></p> : null}
      <TransportBar index={index} axis={axis} moment={moment} transport={transport} />
      <TransportNotes index={index} axis={axis} moment={moment} transport={transport} link={link} />
      <SeatCounts moment={shown} />
      <div className="split rp-maprow">
        <div className="main">
          <Suspense fallback={<Pane title="Map"><p className="nodata rp-mapwait" role="status">Loading the map…</p></Pane>}>
            <MapPane layer={address.lens} onLayer={onLayer} geography={address.geography} onGeography={onGeography} selected={selected} onSelect={onMapSelect} moment={mapMoment}
              actions={race ? <a className="btn sm" href="#race">See this race below</a> : undefined} />
          </Suspense>
        </div>
        <div className="side"><CallLog index={index} logged={shown.logged} onPick={onPick} /></div>
      </div>
      <RacePane index={index} axis={axis} race={race} at={shown.at} prices={address.race ? prices?.get(address.race) : undefined} priceState={priceState}
        unknown={address.unknownRace ?? (address.race && !race ? address.race : null)} onPick={onPick} onClear={onClear} onSeek={seek} sources={sources} />
      <ClosestRaces moment={shown} prices={prices} priceState={priceState} selected={address.race} onPick={onPick} sources={priceRead?.answer ? [...sources, ...priceRead.answer.meta.sources.filter((item) => !sources.some((other) => other.name === item.name))] : sources} />
      <CountPane states={states} choice={address.count} onChoice={onCount} first={race?.contest.state ?? null} year={night.year} axis={axis} frames={night.frames} at={shown.at} onSeek={seek} />
      <div className="rp-end">
        <SourceLine sources={sources}>Every number is the newest count stored at or before the moment shown, with its own time.</SourceLine>
        {limitations.length ? <ul className="rule-list">{limitations.map((text) => <li key={text}>{text}</li>)}</ul> : null}
      </div>
    </div>
  );
}

import { useMemo, useState } from "react";
import { usePastYear, type PresidentYear } from "@/features/election-monitor/pastResults";
import { pastResultsEnabled } from "@/lib/featureFlags";
import { useField } from "../api/client";
import type { Geography } from "../api/types";
import { ComingSoon } from "../forecast/ComingSoon";
import { PARTY_NAMES } from "../format";
import { WhitehallMap } from "../map/WhitehallMap";
import type { MapLayerId } from "../map/types";
import { NoData, Pane, PartyMark, ReadState, ScreenHead, SourceLine } from "../ui/parts";
import { mapFromText, mapText } from "../yourMap/address";
import { BrushPanel } from "../yourMap/BrushPanel";
import { brushesFor, brushesOfResult, nomineeName } from "../yourMap/brushes";
import { ElectoralPane, NominationPane, SenatePane } from "../yourMap/Counts";
import { isResult, picksFrom2024 } from "../yourMap/count";
import { KeepPanel } from "../yourMap/KeepPanel";
import { ListPanel } from "../yourMap/ListPanel";
import { peopleFor } from "../yourMap/lists";
import { NomineePickers } from "../yourMap/NomineePickers";
import { clearMode, isNomination, isUnit, type Mode, paint, PARTY_OF, unitName } from "../yourMap/picks";
import { useSavedMaps } from "../yourMap/saved";
import { SeatTable } from "../yourMap/SeatTable";
import { StateGrid } from "../yourMap/StateGrid";
import { useYourMap } from "../yourMap/useYourMap";
import { buildYourLayer, unitLabel, YOUR_MAP_LAYER } from "../yourMap/yourMapLayer";
import "../yourMap/yourMap.css";

const TABS: Array<{ mode: Mode; label: string; party?: "D" | "R" }> = [
  { mode: "dem", label: "Democratic nomination", party: "D" },
  { mode: "rep", label: "Republican nomination", party: "R" },
  { mode: "president", label: "President" },
  { mode: "senate", label: "Senate" },
];
const SOON: Record<Mode, string> = {
  dem: "How your map compares with our primary forecast",
  rep: "How your map compares with our primary forecast",
  president: "Where you differ from our forecast, and how this matchup performs",
  senate: "Where you differ from our Senate forecast",
};
const ELECTORAL_VOTES_SOURCE = { name: "National Archives, electoral votes by state", url: "https://www.archives.gov/electoral-college/allocation", asOf: "2021-04-26", note: "2020 census, used in 2024 and 2028" };
const RESULT_2024_SOURCE = { name: "MIT Election Data and Science Lab, 2024 returns", url: "https://doi.org/10.7910/DVN/VOQCHQ", asOf: "2026-02-25", note: "Maine's and Nebraska's districts are the published outcomes" };
const STATES: Geography[] = ["state"];
const NO_LAYERS: MapLayerId[] = [];
const ignore = () => undefined;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

/** Fill in the 2028 map yourself (F-99, specs/018-your-map). */
export default function YourMapScreen() {
  const maps = useSavedMaps();
  const { map, mode, fromLink, setMode, change, undo, undoes } = useYourMap(maps.saved);
  const read = useField();
  const field = read.data?.data.candidates ?? null;
  const past = usePastYear<PresidentYear>("president", mode === "president" ? 2024 : null);
  const result2024 = useMemo(() => (past.data ? picksFrom2024(past.data) : null), [past.data]);

  const brushes = useMemo(() => brushesFor(mode, map, field), [mode, map, field]);
  // Undefined until one is chosen, which means the first. Null is the eraser.
  const [chosen, setChosen] = useState<Partial<Record<Mode, string | null>>>({});
  const asked = chosen[mode];
  const brush = asked === null || brushes.some((item) => item.id === asked) ? asked! : brushes[0]?.id ?? null;
  const [last, setLast] = useState<string | null>(null);
  const [said, setSaid] = useState("");

  const text = mapText(map);
  const is2024 = mode === "president" && isResult(map, result2024);
  const shown = useMemo(() => (is2024 && past.data ? brushesOfResult(brushes, past.data.candidates) : brushes), [is2024, past.data, brushes]);
  const layer = useMemo(() => buildYourLayer(map, mode, shown, today(), is2024 ? RESULT_2024_SOURCE : null), [map, mode, shown, is2024]);
  const onPaint = (unit: string) => {
    if (!isUnit(mode, unit)) {
      setSaid(`${unitName(unit)} has no Senate seat up in 2028.`);
      return;
    }
    const next = paint(map, mode, unit, brush);
    setLast(unit);
    setSaid(unitLabel(next, mode, unit, brushes));
    change(unitName(unit), (now) => paint(now, mode, unit, brush));
  };
  const open = (next: Mode) => {
    setLast(null);
    setSaid("");
    setMode(next);
  };

  const nominees = { D: nomineeName(field, map, "D"), R: nomineeName(field, map, "R") };
  const painting = brushes.find((item) => item.id === brush)?.label ?? "Eraser";
  const nobody = isNomination(mode) && field !== null && peopleFor(map, field, PARTY_OF[mode]).length === 0;
  const cut = isNomination(mode) && map.lists[PARTY_OF[mode]].removed.length > 0;
  const empty = Object.keys(map[mode]).length === 0;

  return (
    <div className="ym">
      <ScreenHead title="Your 2028 map" lede="Call every state your own way: who wins each party's nomination there, who wins it in November, and who wins each Senate seat. A pick is your prediction of the result, never how you plan to vote." />
      {fromLink ? <p className="small" role="note">This map came from a link. Names were typed by whoever made it.</p> : null}
      <div className="seg ym-modes" role="group" aria-label="What to fill in">
        {TABS.map((tab) => (
          <button key={tab.mode} type="button" className="btn" aria-pressed={mode === tab.mode} onClick={() => open(tab.mode)}>
            {tab.party ? <PartyMark party={tab.party} /> : null}{tab.label}
          </button>
        ))}
      </div>

      <div className="ym-body">
        {mode === "president" ? (
          <div className="ym-setup">
            <Pane title="The nominees">
              <NomineePickers map={map} field={field} onNominee={(side, key) => change(`the ${PARTY_NAMES[side]} nominee`, (now) => ({ ...now, nominees: { ...now.nominees, [side]: key } }))} />
              <ReadState loading={read.isPending} error={read.error} what="the list of candidates" retry={() => void read.refetch()} />
              {pastResultsEnabled ? (
                <div className="stack ym-start">
                  <button type="button" className="btn sm" disabled={!result2024 || is2024} onClick={() => { change("starting from 2024", (now) => ({ ...now, president: result2024! })); setLast(null); setSaid("Filled in with the actual 2024 result"); }}>Start from 2024's result</button>
                  {past.error ? <p className="small">The 2024 result did not load.</p> : null}
                  {is2024 ? <p className="small"><strong>This is the actual 2024 result</strong>, Harris against Trump, not a prediction for 2028. Change any state from here.</p> : null}
                </div>
              ) : null}
            </Pane>
          </div>
        ) : null}
        {isNomination(mode) ? (
          <div className="ym-setup">
            <ListPanel key={mode} map={map} field={field} side={PARTY_OF[mode]} change={change}
              onAdded={(key) => setChosen((all) => ({ ...all, [mode]: key }))} onChanged={() => { setLast(null); setSaid(""); }} />
          </div>
        ) : null}
        <div className="ym-tools">
          <Pane title="Paint with" actions={<>
            <button type="button" className="btn sm" disabled={!undoes} title={undoes ? `Undo: ${undoes}` : undefined} onClick={() => { undo(); setLast(null); setSaid(`Undone: ${undoes}`); }}>Undo</button>
            <button type="button" className="btn sm" disabled={empty} onClick={() => { change("clearing the map", (now) => clearMode(now, mode)); setLast(null); setSaid("Map cleared"); }}>Clear</button>
          </>}>
            {isNomination(mode) ? <ReadState loading={read.isPending} error={read.error} what="the list of candidates" retry={() => void read.refetch()} /> : null}
            {nobody && cut ? <NoData>You have taken everyone off this list. Put someone back, or add a name.</NoData> : null}
            {nobody && !cut ? <NoData>Nobody is on our list for the {PARTY_NAMES[PARTY_OF[mode]]} nomination yet. People are added when they declare, or when a national poll asks about them. You can add a name to your own map now.</NoData> : null}
            {isNomination(mode) && brushes.length === 0 ? null : <BrushPanel brushes={brushes} brush={brush} onBrush={(next) => setChosen((all) => ({ ...all, [mode]: next }))} />}
          </Pane>
        </div>

        <div className="ym-map">
          <WhitehallMap layer={YOUR_MAP_LAYER} onLayer={ignore} geography="state" onGeography={ignore} geographies={STATES} layers={NO_LAYERS} height={430} extra={layer}
            selected={null} alsoSelected={last ? [last.slice(0, 2)] : undefined} onSelect={(place) => { if (place) onPaint(place); }} />
          <Pane title={mode === "senate" ? "Every seat, as buttons" : "Every state, as buttons"} actions={<span className="small">{isNomination(mode) && brushes.length === 0 ? "Nobody to paint with yet" : `Painting: ${painting}`}</span>}>
            <StateGrid map={map} mode={mode} brushes={shown} last={last} onPaint={onPaint} />
            <p className="small ym-gap">Select a state to paint it. Select it again to clear it.{mode === "president" ? " Maine's and Nebraska's districts go the way their state does until you call them." : ""}</p>
            {mode === "president" ? <SourceLine sources={[ELECTORAL_VOTES_SOURCE]} /> : null}
          </Pane>
          <p className="wh-sr" aria-live="polite">{said}</p>
          {mode === "senate" ? <SeatTable picks={map.senate} /> : null}
        </div>

        <div className="ym-side">
          {mode === "president" ? <ElectoralPane map={map} nominees={nominees} />
            : mode === "senate" ? <SenatePane map={map} onPresident={() => open("president")} />
              : <NominationPane map={map} mode={mode} brushes={brushes} onPresident={() => open("president")}
                  onNominee={(person) => change(`making ${person.label} the nominee`, (now) => ({ ...now, nominees: { ...now.nominees, [PARTY_OF[mode]]: person.id } }))} />}
          <Pane title={SOON[mode]}><ComingSoon /></Pane>
          <KeepPanel text={text} maps={maps} onOpen={(saved) => { change("opening a saved map", () => mapFromText(saved)); setLast(null); }} />
        </div>
      </div>
    </div>
  );
}

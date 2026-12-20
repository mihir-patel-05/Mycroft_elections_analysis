import { useMemo } from "react";
import { Link } from "react-router-dom";
import { NotThere, useElections, useScorecard } from "../api/client";
import type { ElectionInfo, V1Meta } from "../api/types";
import { dateTimeEt } from "../format";
import { comparePath } from "../paths";
import { Calibration } from "../scorecard/Calibration";
import { Method } from "../scorecard/Method";
import { Misses } from "../scorecard/Misses";
import { CUTOFFS, DEFAULT_CUTOFF, findCutoff, useScorecardParams, YEARS, type ParamPatch, type ScorecardParams, type Year } from "../scorecard/params";
import { RaceTable } from "../scorecard/RaceTable";
import { markLevel, type Scorecard } from "../scorecard/scores";
import { SameRaces, Signals } from "../scorecard/Signals";
import { NoData, Pane, ReadState, ScreenHead } from "../ui/parts";
import "../scorecard/scorecard.css";

type SetParams = (patch: ParamPatch) => void;

function YearSwitch({ year, elections, set }: { year: Year; elections: ElectionInfo[] | undefined; set: SetParams }) {
  const scored = (item: Year) => elections?.some((election) => election.year === item && election.hasScorecard);
  return (
    <div className="seg" role="group" aria-label="Election year">
      {YEARS.map((item) => (
        <button key={item} type="button" className="btn" aria-pressed={item === year}
          // A cut-off, a race and the filters belong to one year, so a new year starts without them.
          onClick={() => set({ year: item === YEARS[0] ? null : String(item), cutoff: null, race: null, sort: null, office: null, state: null, result: null, q: null })}>
          {item}{elections && !scored(item) ? " (not scored)" : ""}
        </button>
      ))}
    </div>
  );
}

function CutoffPane({ asked, set }: { asked: string | null; set: SetParams }) {
  const iso = asked ?? DEFAULT_CUTOFF.iso;
  const known = findCutoff(iso);
  return (
    <Pane title="Cut-off">
      <div className="row">
        <div className="seg" role="group" aria-label="Score each signal as of">
          {CUTOFFS.map((item) => (
            <button key={item.iso} type="button" className="btn" aria-pressed={item === known} onClick={() => set({ cutoff: item === DEFAULT_CUTOFF ? null : item.iso })}>{item.label}</button>
          ))}
        </div>
        <span><b className="num">{dateTimeEt(iso)}</b></span>
      </div>
      <p className="prose sc-after" role="status">
        {known ? known.why : "This time came from the link."} Each signal is scored on its last value at or before this time.
      </p>
    </Pane>
  );
}

/** Why a year has no scorecard, and what would change that. Never an empty chart. */
function NotScored({ year, reason, elections }: { year: Year; reason: string; elections: ElectionInfo[] | undefined }) {
  const held = elections?.filter((election) => election.year === year) ?? [];
  const canCompare = ["2020-president", "2024-president"].every((id) => elections?.some((election) => election.id === id));
  return (
    <Pane title={`No scorecard for ${year}`}>
      <div className="stack">
        <NoData>{reason}</NoData>
        <p className="prose"><b>What would change this.</b> A scorecard needs each signal as it stood before the election, with the time it was recorded. That can't be recreated from the result. If we find a source that kept dated prices or poll averages for the {year} races, we can score them the same way.</p>
        {held.length > 0 ? <p className="prose"><b>What we do have for {year}:</b> results for {held.map((election) => election.label).join(", ")}.</p> : null}
        {canCompare ? <p><Link to={comparePath({ from: "2020-president", to: "2024-president" })}>Compare the 2020 and 2024 presidential results</Link></p> : null}
      </div>
    </Pane>
  );
}

function Facts({ card }: { card: Scorecard }) {
  const certified = card.races.filter((race) => race.certified).length;
  const senate = card.races.filter((race) => race.office === "senate").length;
  return (
    <dl className="sc-facts">
      <div><dt className="eyebrow">Scored as of</dt><dd><b className="num">{dateTimeEt(card.cutoff)}</b><span className="small">{findCutoff(card.cutoff)?.label ?? "Chosen in the link"}</span></dd></div>
      <div><dt className="eyebrow">Races</dt><dd><b><span className="num">{card.races.length}</span> federal races</b><span className="small num">{card.races.length - senate} House, {senate} Senate</span></dd></div>
      <div><dt className="eyebrow">Results</dt><dd><b><span className="num">{certified}</span> certified, <span className="num">{card.races.length - certified}</span> provisional</b><span className="small">{certified === card.races.length ? "Every result is certified" : "Scores can change until every race is certified"}</span></dd></div>
    </dl>
  );
}

export function ScorecardView({ card, meta, params, set }: { card: Scorecard; meta: V1Meta; params: ScorecardParams; set: SetParams }) {
  return (
    <>
      <Facts card={card} />
      <Signals card={card} />
      <SameRaces card={card} />
      <Misses card={card} />
      <RaceTable card={card} params={params} set={set} sources={meta.sources} />
      <Calibration card={card} />
      <Method limitations={meta.limitations} />
    </>
  );
}

export default function ScorecardScreen() {
  const { params, set } = useScorecardParams();
  const elections = useElections().data?.data.elections;
  const card = useScorecard(params.year, params.cutoff);
  const answer = card.data?.data;
  const scored = useMemo(() => (answer?.available ? markLevel(answer) : null), [answer]);
  return (
    <div className="sc">
      <ScreenHead
        title="Signal scorecard"
        lede="How market prices and poll averages compared with who won. None of this is a Whitehall forecast."
        actions={<YearSwitch year={params.year} elections={elections} set={set} />}
      />
      {card.data?.meta.isMockData ? <p className="nodata sc-after"><b>Test data.</b> Every figure on this screen is made up.</p> : null}
      {params.year === YEARS[0] ? <CutoffPane asked={params.cutoff} set={set} /> : null}
      {card.error instanceof NotThere
        ? <NoData>The scorecard is not available from this server yet.</NoData>
        : <ReadState loading={card.isLoading} error={card.error} what="the scorecard" retry={() => void card.refetch()} />}
      {answer?.available === false ? <NotScored year={params.year} reason={answer.reason} elections={elections} /> : null}
      {card.data && scored ? <ScorecardView card={scored} meta={card.data.meta} params={params} set={set} /> : null}
    </div>
  );
}

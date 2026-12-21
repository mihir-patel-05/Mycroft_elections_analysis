import { Link } from "react-router-dom";
import type { ElectionId, PlaceData } from "../api/types";
import { margin, votes } from "../format";
import { comparePath } from "../paths";
import { Chip, NoData, Pane, SourceLine } from "../ui/parts";
import { ElectionPair, PairNote } from "./ElectionPair";
import { decidingResults, defaultPair, placeChange, resultLabel } from "./history";
import { pairProblem } from "./pairs";
import { DifferentOffices, SwingText } from "./parts";
import { changeText } from "./rows";
import { mergeSources } from "./sources";

/** Any two elections for this one place. */
export function PlaceCompare({ data, from: fromId, to: toId, onChange }: {
  data: PlaceData;
  /** From the address. Null opens on the newest pair for one office. */
  from: ElectionId | null;
  to: ElectionId | null;
  onChange: (pair: { from: ElectionId; to: ElectionId }) => void;
}) {
  const results = decidingResults(data);
  const opening = defaultPair(data);
  const a = fromId ?? opening?.from.election.id ?? "", b = toId ?? opening?.to.election.id ?? "";
  if (results.length < 2) return <Pane title="Two elections compared"><NoData>We hold {results.length === 1 ? "only one result" : "no results"} for this place, so there is nothing to compare.</NoData></Pane>;
  const from = results.find((result) => result.election.id === a), to = results.find((result) => result.election.id === b);
  const problem = from && to ? pairProblem(from.election, to.election) : null;
  const change = from && to && !problem ? placeChange(data, from, to) : null;
  const { kind, state, id } = data.place;
  return (
    <Pane title="Two elections compared"
      actions={from && to && !problem ? <Link to={comparePath({ from: a, to: b, geo: kind, state: kind === "state" ? null : state, place: id })}>Compare every {kind === "district" ? "House district" : kind}{kind === "state" ? "" : " in the state"}</Link> : null}>
      <div className="stack">
        <div className="cmp-pickers">
          <ElectionPair from={a} to={b} elections={results.map((result) => result.election)} onChange={(pair) => onChange({ from: a, to: b, ...pair })} />
        </div>
        {problem ? <PairNote problem={problem} onSwap={() => onChange({ from: b, to: a })} /> : null}
        {!from || !to ? <NoData>We hold no result here for {[!from && (a || "the earlier election"), !to && (b || "the later election")].filter(Boolean).join(" or ")}.</NoData> : null}
        {change && "reason" in change ? (
          <div className="nodata row">
            <span>{change.reason}</span>
          </div>
        ) : null}
        {from && to && change && "swing" in change ? (
          <div className="cmp-figures">
            <div><p className="eyebrow">Swing</p><p className="mid"><SwingText value={change.swing} /></p><p className="small">in points</p></div>
            <div><p className="eyebrow">Margin</p><p className="mid">{margin(from.margin)} → {margin(to.margin)}</p><p className="small">{resultLabel(from)} to {resultLabel(to)}</p></div>
            <div>
              <p className="eyebrow">Votes cast</p>
              <p className="mid">{votes(to.tally?.total)}</p>
              <p className="small">{change.votesChange === null ? "" : `${changeText(change.votesChange)} from ${votes(from.tally?.total)}`}</p>
            </div>
          </div>
        ) : null}
        {from && to && change ? (
          <div className="row">
            {from.election.office !== to.election.office ? <><DifferentOffices /><span className="small">Part of the change is about the candidates and not the place.</span></> : null}
            {from.provisional || to.provisional ? <><Chip kind="dot">Provisional</Chip><span className="small">Not certified yet, so it can still change.</span></> : null}
          </div>
        ) : null}
        {from && to ? <SourceLine sources={mergeSources([from, to].map(({ election }) => ({ ...election.source, label: election.label })))}>swing is the later margin minus the earlier one</SourceLine> : null}
      </div>
    </Pane>
  );
}

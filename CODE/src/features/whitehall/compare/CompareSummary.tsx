import type { CompareData } from "../api/types";
import { votes } from "../format";
import { Chip, Pane, SourceLine } from "../ui/parts";
import { placesText } from "./pairs";
import { DifferentOffices, SwingText } from "./parts";
import { LEFT_OUT, type Summary } from "./rows";
import { compareSources } from "./sources";

const Count = ({ value }: { value: number }) => <b className="num">{votes(value)}</b>;

/** The comparison in words: how many places, which way they moved, and what was left out and why. */
export function CompareSummary({ data, summary, unknown, filtered }: {
  data: CompareData;
  summary: Summary;
  /** Places dropped by a filter because the figure is missing. */
  unknown: number;
  filtered: boolean;
}) {
  const left = summary.total - summary.compared;
  const uncertified = summary.provisional > 0 || data.to.status === "provisional" || data.from.status === "provisional";
  return (
    <Pane title={`${data.from.label} to ${data.to.label}`}
      actions={<>{data.differentOffices ? <DifferentOffices /> : null}{uncertified ? <Chip kind="dot">Provisional</Chip> : null}</>}>
      <div className="cmp-summary">
        <div>
          <p className="eyebrow">Median swing</p>
          <p className="mid cmp-median">{summary.median === null ? "None" : <SwingText value={summary.median} />}</p>
          <p className="small">{summary.median === null ? "Nothing to compare" : "in points, counting every place once"}</p>
        </div>
        <div className="stack">
          <p className="cmp-words">
            <Count value={summary.compared} /> of {placesText(data.geography, summary.total)}{filtered ? " that match your filters" : ""} can be compared.{" "}
            {summary.compared ? (
              <>
                <Count value={summary.toward.D} /> moved toward Democrats, <Count value={summary.toward.R} /> moved toward Republicans and{" "}
                <Count value={summary.toward.same} /> didn’t move.
              </>
            ) : null}
          </p>
          {left ? (
            <ul className="cmp-left">
              {summary.leftOut.map(({ status, count }) => (
                <li key={status}><Chip kind={LEFT_OUT[status].chip}>{LEFT_OUT[status].label}</Chip> <span><Count value={count} /> left out: {LEFT_OUT[status].why}.</span></li>
              ))}
            </ul>
          ) : null}
          {unknown ? <p className="small"><Count value={unknown} /> more left out because Census has no figure for a filter you set.</p> : null}
          {data.differentOffices ? <p className="small">These are different offices, so part of the change is about the candidates and not the place.</p> : null}
          {uncertified ? (
            <p className="small">
              {summary.provisional ? <><Count value={summary.provisional} /> of the places compared use results that aren’t certified yet.</> : "Some results in this comparison aren’t certified yet."} They can still change.
            </p>
          ) : null}
        </div>
      </div>
      <SourceLine sources={compareSources(data)} />
    </Pane>
  );
}

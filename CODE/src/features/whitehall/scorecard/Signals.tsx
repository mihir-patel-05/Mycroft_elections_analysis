import type { ReactNode } from "react";
import type { SignalScore } from "../api/types";
import { percent, points } from "../format";
import { Chip, NoData, Pane } from "../ui/parts";
import { brierText, FEW_RACES, oneRaceMoves, shareText, SIGNAL_ABOUT, unexplained, type Scorecard } from "./scores";
import { Sources } from "./Sources";

const NO_BRIER = "Not a probability, so it has no Brier score";
const NO_ERROR = "A price gives no margin, so it has no average error";
const brier = (value: number | null) => (value === null ? null : brierText(value));
const averageError = (value: number | null) => (value === null ? null : `${points(value)} pts`);

function Stat({ name, value, missing, note }: { name: string; value: string | null; missing: string; note: ReactNode }) {
  return (
    <div className="sc-stat">
      <dt className="eyebrow">{name}</dt>
      <dd>
        {value === null ? <span className="sc-none">{missing}</span> : <><span className="mid">{value}</span><span className="small">{note}</span></>}
      </dd>
    </div>
  );
}

function Coverage({ signal }: { signal: SignalScore }) {
  const left = unexplained(signal);
  const missing = signal.of - signal.scored;
  return (
    <div className="stack">
      <div className="sc-cover">
        <span><b className="num">{signal.scored} of {signal.of}</b> races scored</span>
        <span className="sc-bar hatch-bg" aria-hidden="true"><i style={{ width: percent((100 * signal.scored) / signal.of) }} /></span>
      </div>
      {missing > 0 ? (
        <>
          <p className="small sc-flush"><b className="num">{missing}</b> not scored, and not counted as wrong:</p>
          <ul className="sc-reasons">
            {signal.notScored.map((item) => <li key={item.reason}><span>{item.reason}</span><span className="num">{item.count}</span></li>)}
            {left > 0 ? <li><span>No reason recorded</span><span className="num">{left}</span></li> : null}
          </ul>
        </>
      ) : null}
      <p className="sc-flush">
        Scored on <b className="num">{signal.certified}</b> certified and <b className="num">{signal.provisional}</b> provisional results.
      </p>
    </div>
  );
}

function SignalBlock({ signal }: { signal: SignalScore }) {
  const scored = signal.scored > 0;
  const on = <>on <span className="num">{signal.scored} of {signal.of}</span> races</>;
  return (
    <article className="sc-signal" aria-label={signal.label}>
      <div className="row">
        <h3 className="h3">{signal.label}</h3>
        <Chip kind="plain">{signal.type}</Chip>
      </div>
      <p className="prose">{SIGNAL_ABOUT[signal.id]}</p>
      {scored ? (
        <dl className="sc-stats">
          <Stat name="Brier score" value={brier(signal.brier)} missing={NO_BRIER} note={<>{on}. Lower is better</>} />
          <Stat name="Races called right" value={shareText(signal.calledRight)} missing="" note={<><span className="num">{signal.calledRight.right} of {signal.calledRight.of}</span> races scored</>} />
          <Stat name="Average error" value={averageError(signal.averageError)} missing={NO_ERROR} note={on} />
        </dl>
      ) : <NoData>Not scored: it had no usable value in any race at this cut-off.</NoData>}
      <Coverage signal={signal} />
      <Sources sources={[signal.source]} />
    </article>
  );
}

export function Signals({ card }: { card: Scorecard }) {
  return (
    <Pane title="Scores by signal">
      <p className="prose sc-gap">
        <b>Brier score:</b> lower is better; 0 is perfect, 0.25 is a coin flip. <b>Average error:</b> how far the margin was from the final one.
        Each signal is scored only on races where it had a value at the cut-off.
      </p>
      <div className="cols sc-signals">{card.signals.map((signal) => <SignalBlock key={signal.id} signal={signal} />)}</div>
    </Pane>
  );
}

/** One figure on the shared races, with the same figure on every race the signal covered under it. */
function Pair({ value, all, of, why = "" }: { value: string | null; all: string | null; of: number; why?: string }) {
  if (value === null) return <td className="small">{why}</td>;
  return <td><div className="mid">{value}</div><div className="small">{all} on all <span className="num">{of}</span> it covered</div></td>;
}

export function SameRaces({ card }: { card: Scorecard }) {
  const { races, signals } = card.sameRaces;
  const moves = oneRaceMoves(races);
  const pairs = signals.flatMap((same) => card.signals.filter((all) => all.id === same.id).map((all) => ({ same, all })));
  return (
    <Pane title="The same races, side by side" actions={<span className="small"><span className="num">{races}</span> {races === 1 ? "race" : "races"} both signals covered</span>}>
      {races === 0 || moves === null ? <NoData>No race had a value from every signal at this cut-off, so there is nothing to compare side by side.</NoData> : (
        <>
          <p className="prose sc-gap">
            The scores above come from different sets of races, and some races are much easier to call than others. A signal that covers many safe seats
            has an easier test than one that covers only close ones. Here every signal is scored on the same <span className="num">{races}</span> races.
          </p>
          {races < FEW_RACES ? (
            <p className="nodata sc-gap"><b>Few races.</b> With only {races}, one race going the other way moves races called right by {points(moves)} points. Small differences here mean little.</p>
          ) : null}
          <div className="tbl-box" role="region" aria-label="Scores on the same races" tabIndex={0}>
            <table className="tbl sc-same">
              <thead><tr><th scope="col">Same {races} races</th>{pairs.map(({ all }) => <th key={all.id} scope="col">{all.label}</th>)}</tr></thead>
              <tbody>
                <tr>
                  <th scope="row">Races called right</th>
                  {pairs.map(({ same, all }) => <Pair key={all.id} value={`${same.calledRight.right} (${shareText(same.calledRight)})`} all={shareText(all.calledRight)} of={all.scored} />)}
                </tr>
                <tr>
                  <th scope="row">Brier score<div className="small">Lower is better</div></th>
                  {pairs.map(({ same, all }) => <Pair key={all.id} value={brier(same.brier)} all={brier(all.brier)} of={all.scored} why={NO_BRIER} />)}
                </tr>
                <tr>
                  <th scope="row">Average error<div className="small">Lower is better</div></th>
                  {pairs.map(({ same, all }) => <Pair key={all.id} value={averageError(same.averageError)} all={averageError(all.averageError)} of={all.scored} why={NO_ERROR} />)}
                </tr>
              </tbody>
            </table>
          </div>
          {races >= FEW_RACES ? <p className="small sc-after">One race going the other way moves races called right by {points(moves)} points.</p> : null}
          <Sources sources={card.signals.map((signal) => signal.source)} />
        </>
      )}
    </Pane>
  );
}

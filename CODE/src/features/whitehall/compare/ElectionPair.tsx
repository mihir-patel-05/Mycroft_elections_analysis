import type { ElectionId, ElectionInfo } from "../api/types";
import { electionGroups, OFFICE_LABELS, type PairProblem } from "./pairs";

function ElectionSelect({ label, value, elections, onChange }: { label: string; value: ElectionId; elections: ElectionInfo[]; onChange: (id: ElectionId) => void }) {
  const held = elections.some((election) => election.id === value);
  return (
    <label className="field">
      {label}
      <select className="sel" value={value} onChange={(event) => onChange(event.target.value)}>
        {held ? null : <option value={value}>{value ? `${value.slice(0, 20)} (not held)` : "Pick one"}</option>}
        {electionGroups(elections).map((group) => (
          <optgroup key={group.office} label={OFFICE_LABELS[group.office]}>
            {group.elections.map((election) => <option key={election.id} value={election.id}>{election.label}</option>)}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/** The two elections being compared. Both are always offered in full; a pair that doesn't work is explained by `PairNote`. */
export function ElectionPair({ from, to, elections, onChange }: { from: ElectionId; to: ElectionId; elections: ElectionInfo[]; onChange: (pair: { from?: ElectionId; to?: ElectionId }) => void }) {
  const [a, b] = [from, to].map((id) => elections.find((election) => election.id === id));
  const inOrder = Boolean(a && b && a.year < b.year);
  return (
    <>
      <ElectionSelect label="Earlier election" value={from} elections={elections} onChange={(id) => onChange({ from: id })} />
      <button type="button" className="btn cmp-swap" disabled={inOrder} onClick={() => onChange({ from: to, to: from })}
        title={inOrder ? "Already in date order" : undefined}>
        Swap
      </button>
      <ElectionSelect label="Later election" value={to} elections={elections} onChange={(id) => onChange({ to: id })} />
    </>
  );
}

export const PairNote = ({ problem, onSwap }: { problem: PairProblem; onSwap: () => void }) => (
  <div className="nodata row" role="status">
    <span>{problem.text}</span>
    {problem.fixable ? <button type="button" className="btn sm" onClick={onSwap}>Put them in date order</button> : null}
  </div>
);

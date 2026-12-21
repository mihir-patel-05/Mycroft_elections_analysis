import type { ElectionId, PlaceData, PlaceElection } from "../api/types";
import { hasMargin, pickedResults, resultLabel, resultText, splitByLines } from "./history";

/** A small bar from the middle: left is a Democratic lead, right a Republican one, on one scale for the whole list. */
function MarginBar({ value, limit }: { value: number; limit: number }) {
  const width = (Math.min(Math.abs(value), limit) / limit) * 50;
  return (
    <span className="cmp-mini" aria-hidden="true">
      <span style={{ width: `${width}%`, left: value > 0 ? `${50 - width}%` : "50%", background: value > 0 ? "var(--dem)" : "var(--rep)" }} />
    </span>
  );
}

function Lines({ results, limit, picked }: { results: PlaceElection[]; limit: number; picked: Set<PlaceElection> }) {
  return (
    <ul className="cmp-results">
      {results.map((result, index) => (
        <li key={`${result.election.id}-${index}`}>
          <span className={picked.has(result) ? "hl" : undefined}>{resultLabel(result)}</span>
          {hasMargin(result) ? <MarginBar value={result.margin!} limit={limit} /> : <span className="cmp-mini none" aria-hidden="true" />}
          <span className="num">{resultText(result)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Every election we hold for a place, newest first. Results on earlier district lines are listed apart. */
export function PlaceResults({ data, elections }: { data: PlaceData; elections: ElectionId[] }) {
  const picked = pickedResults(data, elections);
  const { current, earlier } = splitByLines(data);
  const limit = Math.max(20, ...data.elections.filter(hasMargin).map((result) => Math.abs(result.margin!)));
  return (
    <>
      <Lines results={current} limit={limit} picked={picked} />
      {earlier.length ? (
        <>
          <p className="eyebrow">On earlier district lines</p>
          <p className="small">These results are for a different area with the same number, so don’t compare them with the ones above.</p>
          <Lines results={earlier} limit={limit} picked={picked} />
        </>
      ) : null}
    </>
  );
}

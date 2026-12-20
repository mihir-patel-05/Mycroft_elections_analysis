import { useMemo } from "react";
import { Link } from "react-router-dom";
import type { ElectionId, PlaceCandidate, PlaceData, PlaceElection, SourceNote } from "../api/types";
import { DASH, margin, percent, votes } from "../format";
import { racePath } from "../paths";
import { Chip, NoData, Pane, PartyMark, SourceLine } from "../ui/parts";
import { hasMargin, historyChart, OFFICE_LETTER, pickedResults, resultLabel, resultText, splitByLines } from "./history";
import { OFFICE_LABELS } from "./pairs";
import { mergeSources } from "./sources";
import { useWidth } from "./useWidth";

const HEIGHT = 270;
const SIZE = 16;

function Chart({ data, picked }: { data: PlaceData; picked: Set<PlaceElection> }) {
  const [box, width] = useWidth(900);
  const frame = useMemo(() => ({ left: 44, right: width - 4, top: 10, bottom: HEIGHT - 26 }), [width]);
  const chart = useMemo(() => historyChart(data, frame), [data, frame]);
  if (!chart.marks.length) return <NoData>None of the results here has a two-sided margin to draw.</NoData>;
  const offices = [...new Set(chart.marks.map((mark) => mark.result.election.office))];
  const every = Math.ceil(chart.years.length / Math.max(1, Math.floor((frame.right - frame.left) / 44)));
  return (
    <>
      <div className="legend">
        {offices.map((office) => <span key={office}><b className="cmp-letter">{OFFICE_LETTER[office]}</b> {OFFICE_LABELS[office]}</span>)}
        {picked.size ? <span><b className="cmp-letter on">{OFFICE_LETTER[offices[0]]}</b> Being compared</span> : null}
        {chart.marks.some((mark) => mark.result.provisional) ? <span><b className="cmp-letter dot">{OFFICE_LETTER[offices[0]]}</b> Provisional</span> : null}
        {chart.earlierTo !== null ? <span><b className="cmp-letter band" /> Earlier district lines</span> : null}
      </div>
      <div className="cmp-chart" ref={box}>
        <svg className="ch" viewBox={`0 0 ${width} ${HEIGHT}`} height={HEIGHT} role="img" aria-label={`Margin in each election in ${data.place.name}. The table below has every figure.`}>
          {chart.earlierTo !== null ? (
            <g>
              <rect className="cmp-band" x={frame.left} y={frame.top} width={chart.earlierTo - frame.left} height={frame.bottom - frame.top} />
              <line className="dash" x1={chart.earlierTo} x2={chart.earlierTo} y1={frame.top} y2={frame.bottom} />
            </g>
          ) : null}
          {chart.grid.map((line) => (
            <g key={line.value}>
              <line className={line.value === 0 ? "ax" : "gr"} x1={frame.left} x2={frame.right} y1={line.y} y2={line.y} />
              <text x={frame.left - 6} y={line.y + 3.5} textAnchor="end">{line.value === 0 ? "Tie" : `${line.value > 0 ? "D" : "R"}+${Math.abs(line.value)}`}</text>
            </g>
          ))}
          {chart.years.map(({ year, x }, index) => ((chart.years.length - 1 - index) % every === 0 ? <text key={year} x={x} y={HEIGHT - 8} textAnchor="middle">{year}</text> : null))}
          {chart.joins.map(([a, b]) => <line key={`${a.result.election.id}-${b.result.election.id}`} className="cmp-join" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />)}
          {chart.marks.map(({ result, x, y, letter }, index) => (
            <g key={`${result.election.id}-${index}`} className={`cmp-mark${picked.has(result) ? " on" : ""}${result.provisional ? " dot" : ""}`}>
              <title>{`${resultLabel(result)}: ${margin(result.margin)}`}</title>
              <rect x={x - SIZE / 2} y={y - SIZE / 2} width={SIZE} height={SIZE} rx={2} />
              <text x={x} y={y + 3.8} textAnchor="middle">{letter}</text>
            </g>
          ))}
        </svg>
      </div>
      {chart.undrawn.length ? <p className="small cmp-note">Not drawn: {chart.undrawn.map((result) => `${resultLabel(result)} (${resultText(result).toLowerCase()})`).join(", ")}.</p> : null}
    </>
  );
}

const MOST = 4;
function Candidates({ list }: { list: PlaceCandidate[] }) {
  if (!list.length) return null;
  const rest = list.length - MOST;
  return (
    <ul className="cmp-cands">
      {list.slice(0, MOST).map((candidate, index) => (
        <li key={`${candidate.name}-${index}`}>
          <PartyMark party={candidate.party} /> {candidate.writeIn ? "Write-ins" : `${candidate.name} (${candidate.partyLabel})`}
          <span className="num">{candidate.pct === null ? votes(candidate.votes) : percent(candidate.pct)}</span>
        </li>
      ))}
      {rest > 0 ? <li className="small">and {rest} more</li> : null}
    </ul>
  );
}

const share = (result: PlaceElection, side: "d" | "r") => (hasMargin(result) && result.tally?.total ? percent((result.tally[side] / result.tally.total) * 100) : DASH);

function Rows({ results }: { results: PlaceElection[] }) {
  return results.map((result, index) => (
    <tr key={`${result.election.id}-${index}`}>
      <th scope="row">
        <span className="row">
          {/* Only 2026 has race pages. */}
          {result.raceCode && result.election.year === 2026 ? <Link to={racePath(result.raceCode)}>{resultLabel(result)}</Link> : <b>{resultLabel(result)}</b>}
          {result.provisional ? <Chip kind="dot">Provisional</Chip> : null}
        </span>
        <Candidates list={result.candidates} />
      </th>
      <td className="r num cmp-wide">{share(result, "d")}</td>
      <td className="r num cmp-wide">{share(result, "r")}</td>
      <td className="r">{hasMargin(result) ? <b className="num">{margin(result.margin)}</b> : <Chip kind={result.status === "unopposed" ? "hatch" : "dash"}>{resultText(result)}</Chip>}</td>
      <td className="r num">{votes(result.tally?.total)}</td>
    </tr>
  ));
}

/** Every result here, as a chart and a table. Results on earlier district lines sit apart in both. */
export function PlaceHistory({ data, sources, elections }: { data: PlaceData; sources: SourceNote[]; elections: ElectionId[] }) {
  const picked = pickedResults(data, elections);
  const { current, earlier } = splitByLines(data);
  return (
    <Pane title="Every election here">
      {data.elections.length === 0 ? <NoData>We hold no results for this place.</NoData> : (
        <>
          <Chart data={data} picked={picked} />
          <div className="tbl-box cmp-history">
            <table className="tbl cmp-table">
              <caption className="wh-sr">Every election in {data.place.name}, newest first</caption>
              <thead>
                <tr><th scope="col">Election</th><th scope="col" className="r cmp-wide">Democratic</th><th scope="col" className="r cmp-wide">Republican</th><th scope="col" className="r">Margin</th><th scope="col" className="r">Votes</th></tr>
              </thead>
              <tbody><Rows results={current} /></tbody>
              {earlier.length ? (
                <tbody>
                  <tr className="cmp-divider"><th scope="rowgroup" colSpan={5}><b>On earlier district lines.</b> These results are for a different area with the same number, so they can’t be compared with the ones above.</th></tr>
                  <Rows results={earlier} />
                </tbody>
              ) : null}
            </table>
          </div>
        </>
      )}
      <SourceLine sources={mergeSources(sources)}>shares are of all votes cast</SourceLine>
    </Pane>
  );
}

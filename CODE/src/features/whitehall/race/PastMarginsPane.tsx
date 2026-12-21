import { decisiveRace, presidentResult, raceResult, usePastYear, type AreaResult, type HouseYear, type PresidentYear, type SenateYear } from "@/features/election-monitor/pastResults";
import { pastResultsEnabled } from "@/lib/featureFlags";
import { demMargin, marginText as pastText } from "@/features/war-room/terrain";
import { margin } from "../format";
import { NoData, Pane, PartyMark, SourceLine } from "../ui/parts";
import { aboutRace } from "./useRace";

/** Margins past this many points run off the end of the bar, labelled. */
const SCALE = 15;
const SENATE_ROWS = 3;

/** A bar from the middle: left for Democrats, right for Republicans, so neither side's line sits closer. */
function Bar({ value }: { value: number | null }) {
  const width = value === null ? 0 : (Math.min(Math.abs(value), SCALE) / SCALE) * 50;
  return (
    <span className="rc-mbar" aria-hidden="true">
      <span className="rc-mid" />
      {width > 0 ? <i className={`rc-fill ${value! > 0 ? "d" : "r"}`} style={value! > 0 ? { right: "50%", width: `${width}%` } : { left: "50%", width: `${width}%` }} /> : null}
    </span>
  );
}

/**
 * Past margins from the MIT Election Lab files: the last two presidential races statewide, and the state's last
 * Senate races or the district's 2024 House race. District lines only match the map's for 2024, so no earlier House
 * row is shown.
 */
export function PastMarginsPane({ code }: { code: string }) {
  const { state, house, redrawn } = aboutRace(code);
  const p24 = usePastYear<PresidentYear>("president", 2024);
  const p20 = usePastYear<PresidentYear>("president", 2020);
  const s24 = usePastYear<SenateYear>("senate", house ? null : 2024);
  const s22 = usePastYear<SenateYear>("senate", house ? null : 2022);
  const s20 = usePastYear<SenateYear>("senate", house ? null : 2020);
  const s18 = usePastYear<SenateYear>("senate", house ? null : 2018);
  const h24 = usePastYear<HouseYear>("house", house ? 2024 : null);
  if (!pastResultsEnabled) return <Pane id="past" title="Past margins"><NoData>Past results are switched off on this site.</NoData></Pane>;

  const president = (query: typeof p24, year: number) => ({
    label: `${year} President${house ? ", statewide" : ""}`,
    loading: query.isPending,
    result: query.data ? presidentResult(query.data.states[state]?.votes, query.data.candidates) : null,
  });
  const rows: Array<{ label: string; loading: boolean; result: AreaResult | null }> = [
    ...(house ? [{ label: redrawn ? "2024 House, on earlier lines" : "2024 House", loading: h24.isPending, result: h24.data ? raceResult(decisiveRace(h24.data.districts[code])) : null }] : []),
    president(p24, 2024),
    ...(!house
      ? ([[s24, 2024], [s22, 2022], [s20, 2020], [s18, 2018]] as const)
        .filter(([query]) => query.isPending || Boolean(query.data?.states[state]?.length))
        .slice(0, SENATE_ROWS)
        .map(([query, year]) => ({ label: `${year} Senate`, loading: query.isPending, result: query.data ? raceResult(decisiveRace(query.data.states[state])) : null }))
      : []),
    president(p20, 2020),
  ];
  const failed = [p24, p20, s24, s22, s20, s18, h24].some((query) => query.isError);
  return (
    <Pane id="past" title="Past margins">
      <div className="stack">
        <p className="row rc-between small" aria-hidden="true"><span>Toward Democrats</span><span>Even</span><span>Toward Republicans</span></p>
        <dl className="kv rc-margins">
          {rows.map((row) => {
            const between = row.result ? demMargin(row.result) : null;
            const text = row.result ? (between === null ? pastText(row.result) : margin(between)) : row.loading ? "Loading…" : "Could not load";
            return (
              <div key={row.label} className="rc-mrow">
                <dt>{row.label}</dt>
                <dd><Bar value={between} /></dd>
                <dd className="num">{between ? <PartyMark party={between > 0 ? "D" : "R"} /> : null}{text}</dd>
              </div>
            );
          })}
        </dl>
        {failed ? <p className="small" role="alert">Some years could not be loaded.</p> : null}
        <SourceLine sources={[{ name: "MIT Election Data and Science Lab", url: "https://electionlab.mit.edu/data", asOf: null }]}>Shares of all votes cast. Bars stop at {SCALE} points either way.</SourceLine>
      </div>
    </Pane>
  );
}

import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { houseHolders, useSeatHolders } from "@/features/election-monitor/oddsMap";
import { isRedistricted } from "@/features/election-monitor/map/redistricting";
import { SENATE_RACES_2026 } from "@/features/simulator/midterms/races2026";
import { raceState, STATE_NAMES } from "@/features/war-room/raceCodes";
import { HOUSE_CODES, SENATE_CODES } from "@/features/war-room/results/liveResults";
import { DASH, dateTimeEt, margin, votes } from "../format";
import { racePath } from "../paths";
import { ScreenHead, SourceLine } from "../ui/parts";
import { DEFAULT_LIST, listRows, raceOrder, readListParams, shownRows, SORTS, STATUSES, statusText, writeListParams, type ListParams } from "./list";
import { ResultState } from "./ResultPanes";
import { resultSources } from "./sources";
import { useLiveRace } from "./useRace";

const CODES = raceOrder([...SENATE_CODES, ...HOUSE_CODES]);
const STATES = [...new Set(CODES.map(raceState))];
const OFF: Record<string, string> = {
  off: "Live results are switched off on this site, so every race shows as not reported.",
  "not-connected": "No results source is connected, so every race shows as not reported.",
  "switched-off": "The results source was switched off, so every race shows as not reported.",
};

/** Every 2026 Senate and House race with its result, margin, status and call. Filters live in the address. */
export function RaceList() {
  const [search, setSearch] = useSearchParams();
  const params = readListParams(search);
  const { state, board, retry } = useLiveRace("");
  const holders = useSeatHolders(true);
  const house = useMemo(() => (holders.data ? houseHolders(holders.data) : null), [holders.data]);
  const rows = useMemo(() => listRows(CODES, board, (code) => {
    if (code.endsWith("-SEN")) {
      const senate = SENATE_RACES_2026[code.slice(0, 2)];
      return senate ? { party: senate.holder, name: senate.incumbent } : null;
    }
    return isRedistricted(code.slice(0, 2)) ? null : house?.get(code) ?? null;
  }), [board, house]);
  const key = search.toString();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- params is read from the address, which `key` stands for
  const shown = useMemo(() => shownRows(rows, params), [rows, key]);
  const set = (patch: Partial<ListParams>) => setSearch(writeListParams({ ...params, ...patch }), { replace: true, preventScrollReset: true });
  const filtered = writeListParams({ ...params, sort: DEFAULT_LIST.sort }).toString() !== "";
  const anyRace = board ? [...board.races.values()][0] : undefined;
  return (
    <>
      <ScreenHead title="Races" lede="Every 2026 Senate and House race: who won, by how much, and where the count stands. Open a race for its count, certification, night and swing." />
      <ResultState loading={state.kind === "loading"} failed={state.kind === "unavailable"} off={OFF[state.kind] ?? null} retry={retry} />
      <div className="rc-filters" role="search" aria-label="Filter the races">
        <label className="field">Find a race
          <input type="search" value={params.q} placeholder="PA-07, Ohio or a name" onChange={(event) => set({ q: event.target.value })} />
        </label>
        <label className="field">Chamber
          <select value={params.chamber} onChange={(event) => set({ chamber: event.target.value as ListParams["chamber"] })}>
            <option value="all">Senate and House</option><option value="senate">Senate</option><option value="house">House</option>
          </select>
        </label>
        <label className="field">State
          <select value={params.state ?? ""} onChange={(event) => set({ state: event.target.value || null })}>
            <option value="">All states</option>
            {STATES.map((code) => <option key={code} value={code}>{STATE_NAMES[code] ?? code}</option>)}
          </select>
        </label>
        <label className="field">Status
          <select value={params.status} onChange={(event) => set({ status: event.target.value as ListParams["status"] })}>
            {STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="field">Order
          <select value={params.sort} onChange={(event) => set({ sort: event.target.value as ListParams["sort"] })}>
            {SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <p className="row rc-between small" aria-live="polite">
        <span>{shown.length === rows.length ? `All ${rows.length} races` : `${shown.length} of ${rows.length} races`}{params.sort === "closest" ? ". Closest by the gap between the top Democrat and Republican; races without both come last." : "."}</span>
        {filtered ? <button type="button" className="btn sm" onClick={() => set({ ...DEFAULT_LIST, sort: params.sort })}>Clear the filters</button> : null}
      </p>
      <div className="tbl-box">
        <table className="tbl rc-list">
          <caption className="wh-sr">2026 Senate and House races</caption>
          <thead><tr><th scope="col">Race</th><th scope="col">Result</th><th scope="col" className="r">Margin</th><th scope="col" className="r rc-wide">Votes</th><th scope="col">Status</th><th scope="col" className="rc-wide">Called</th></tr></thead>
          <tbody>
            {shown.map((row) => {
              const call = row.race?.calls.find((item) => item.kind === "WINNER");
              return (
                <tr key={row.code}>
                  <th scope="row"><Link className="lnk num" to={racePath(row.code)}>{row.label}</Link></th>
                  <td>{row.result}</td>
                  <td className="r num">{row.margin === null ? DASH : margin(row.margin)}</td>
                  <td className="r num rc-wide">{row.votes === null ? DASH : votes(row.votes)}</td>
                  <td className="small">{statusText(row)}</td>
                  <td className="small rc-wide">{call ? `${call.calledBy}, ${dateTimeEt(call.calledAt)}` : DASH}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 ? <p className="nodata">No race matches these filters.</p> : null}
      </div>
      {anyRace ? <SourceLine sources={resultSources(anyRace).slice(0, 1).map((source) => ({ ...source, asOf: board?.updatedAt ?? source.asOf }))}>Margin is Democratic minus Republican share of all votes in the deciding count.</SourceLine> : null}
    </>
  );
}

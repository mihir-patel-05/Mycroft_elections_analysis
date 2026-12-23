import { WebLink } from "@/components/WebLink";
import type { LiveRace } from "@/features/war-room/results/liveResults";
import { asOfEt } from "../format";
import { Pane } from "../ui/parts";
import { resultSources } from "./sources";

interface Row { part: string; label: string; source: string; url: string | null; asOf?: string | null }

/** Every source on the page in one table. Each part's own line carries its "as of"; the count's and certification's are repeated here. */
export function SourcesFoot({ race, house }: { race: LiveRace | undefined; house: boolean }) {
  const [feed, state] = race ? resultSources(race) : [];
  const rows: Row[] = [
    { part: "result", label: "Result", source: feed?.name ?? "The results feed", url: feed?.url ?? null, asOf: feed?.asOf ?? null },
    { part: "certification", label: "Certification", source: state?.name ?? (race ? "No certification recorded yet" : "The results feed's certification record"), url: state?.url ?? null, asOf: state?.asOf ?? null },
    { part: "night", label: "The night", source: `${feed?.name ?? "The results feed"}'s counts as we read them, and Kalshi's hourly market prices`, url: null },
    { part: "swing", label: "Swing by county", source: `MIT Election Data and Science Lab (2024 President) and ${feed?.name ?? "the results feed"} (${house ? "2026 House" : "2026 Senate"})`, url: "https://electionlab.mit.edu/data" },
    { part: "signals", label: "Signals at the cut-off", source: "Kalshi market prices; public polls collected by VoteHub, averaged by us", url: null },
    { part: "candidates", label: "Candidates and money", source: "Federal Election Commission filings", url: "https://www.fec.gov" },
    { part: "polls", label: "Polls", source: "VoteHub (CC BY 4.0)", url: "https://votehub.com" },
    { part: "past", label: "Past margins", source: "MIT Election Data and Science Lab", url: "https://electionlab.mit.edu/data" },
    { part: "people", label: "People", source: "U.S. Census Bureau, American Community Survey 5-year estimates", url: "https://www.census.gov/programs-surveys/acs" },
  ];
  return (
    <Pane id="sources" title="Sources">
      <div className="tbl-box">
        <table className="tbl">
          <caption className="wh-sr">Every source on this page</caption>
          <thead><tr><th scope="col">What</th><th scope="col">Source</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.part}>
                <th scope="row"><a className="lnk" href={`#${row.part}`}>{row.label}</a></th>
                <td>
                  {row.url ? <WebLink href={row.url}>{row.source}</WebLink> : row.source}
                  <span className="small">{row.asOf ? <>, as of <span className="num">{asOfEt(row.asOf)}</span></> : row.asOf === undefined ? ". Its time is shown in its part." : ", time not known"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Pane>
  );
}

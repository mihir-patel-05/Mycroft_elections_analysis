import { Link } from "react-router-dom";
import { WebLink } from "@/components/WebLink";
import type { LiveBoard } from "@/features/war-room/results/liveResults";
import { votes as whole } from "../format";
import { racePath } from "../paths";
import { Chip, Pane, PartyMark, SourceLine } from "../ui/parts";
import { GROUPS, type CountStatus, type OpenRace } from "./status";

const dayEt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

function OpenTable({ rows }: { rows: OpenRace[] }) {
  return (
    <div className="tbl-box hm-open">
      <table className="tbl">
        <caption className="wh-sr">Races not settled, with what is outstanding in each</caption>
        <thead><tr><th scope="col">Race</th><th scope="col">Call</th><th scope="col">Leader</th><th scope="col" className="r">Margin</th><th scope="col">What is outstanding</th><th scope="col">Last change</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.code}>
              <td><Link to={racePath(row.code)}>{row.label}</Link></td>
              <td>{row.call}</td>
              <td>{row.leader ? <><PartyMark party={row.leader.party} label />{row.leader.name}</> : <span className="small">No leader</span>}</td>
              <td className="r num">{row.margin}</td>
              <td>{row.sourceUrl ? <WebLink href={row.sourceUrl}>{row.outstanding}</WebLink> : row.outstanding}</td>
              <td className="num">{row.changed ? dayEt.format(new Date(row.changed)) : "Not known"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** All 470 races by where they stand, then the ones not settled. */
export function CountStatusPane({ board, status, open }: { board: LiveBoard; status: CountStatus; open: OpenRace[] }) {
  const { counts, total } = status;
  const label = `Of ${total} races: ${GROUPS.filter(({ id }) => counts[id] > 0).map(({ id, label: name }) => `${counts[id]} ${name.toLowerCase()}`).join(", ")}.`;
  return (
    <Pane title={`Count status · ${whole(total)} races`}>
      <div className="hm-bar" role="img" aria-label={label}>
        {GROUPS.filter(({ id }) => counts[id] > 0).map(({ id }) => (
          <span key={id} className={`hm-g-${id}${id === "counting" || id === "disputed" ? " hatch-bg" : ""}`} style={{ flex: counts[id] }} />
        ))}
      </div>
      <div className="hm-groups">
        {GROUPS.map(({ id, label: name, chip, why }) => (
          <div key={id} data-empty={counts[id] === 0 || undefined}>
            <span className="mid num">{whole(counts[id])}</span>
            <Chip kind={chip}>{name}</Chip>
            <p className="small">{why}{id === "counting" && status.rankedChoice ? ` ${status.rankedChoice} of these ${status.rankedChoice === 1 ? "is a ranked-choice count" : "are ranked-choice counts"}.` : ""}</p>
          </div>
        ))}
      </div>
      <div className="row hm-open-h">
        <h3 className="h3">{open.length ? `The ${whole(open.length)} ${open.length === 1 ? "race" : "races"} not settled` : "Races not settled"}</h3>
        <span className="small">Still counting, without a call, in a recount or contest, or waiting for a runoff</span>
      </div>
      {open.length ? <OpenTable rows={open} /> : <p className="prose">Every race has a winner, and none is still counting, in a recount or waiting for a runoff.</p>}
      <div className="tbl-foot">
        <SourceLine sources={[{ name: board.source.name, url: board.source.url, asOf: board.updatedAt, note: "unofficial until each state certifies" }]} />
      </div>
    </Pane>
  );
}

import { Link } from "react-router-dom";
import type { Side } from "@/features/simulator/model";
import { webLink } from "@/lib/webLink";
import { PARTY_PLURALS } from "../format";
import { placePath } from "../paths";
import { SENATE_SEAT_NOTES, type SenateSeat2028 } from "../seats2028";
import { Chip, NoData, Pane, PartyMark } from "../ui/parts";
import { seatsHeldBy } from "./senate";

function Holder({ seats, holder }: { seats: Record<string, SenateSeat2028>; holder: Side }) {
  const rows = seatsHeldBy(seats, holder);
  const leaving = rows.filter((row) => row.retiring).length;
  return (
    <div>
      <h3 className="h3"><PartyMark party={holder} />Held by {PARTY_PLURALS[holder]}: <span className="num">{rows.length}</span></h3>
      <p className="small h28-tight">{leaving ? `${leaving} not running again` : "No retirements recorded"}</p>
      {rows.length ? (
        <div className="tbl-box">
          <table className="tbl">
            <thead><tr><th>State</th><th>Senator</th><th>2028</th></tr></thead>
            <tbody>
              {rows.map((row) => {
                const source = webLink(row.retiring?.source);
                return (
                  <tr key={row.code}>
                    <td><Link to={placePath(row.code.slice(0, 2))}>{row.state}</Link></td>
                    <td>{row.senator}</td>
                    <td>
                      {row.special ? <><Chip kind="dot">Special election</Chip>{" "}</> : null}
                      {row.retiring ? <><Chip>Not running</Chip>{source ? <> <a className="small" href={source} target="_blank" rel="noreferrer">Source<span className="wh-sr"> for {row.senator}</span></a></> : null}</> : row.special ? null : <><span aria-hidden="true">–</span><span className="wh-sr">No retirement recorded</span></>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/** Every Senate seat on the 2028 ballot, by the party that holds it now. */
export function SenateSeats({ seats }: { seats: Record<string, SenateSeat2028> }) {
  return (
    <Pane id="senate" title="Senate seats up in 2028">
      {Object.keys(seats).length ? (
        <>
          <div className="cols"><Holder seats={seats} holder="D" /><Holder seats={seats} holder="R" /></div>
          {Object.entries(SENATE_SEAT_NOTES).filter(([code]) => seats[code]).map(([code, note]) => (
            <p key={code} className="small h28-gap"><b>{seats[code].senator} ({code}):</b> {note.text} <a href={note.source} target="_blank" rel="noreferrer">Source<span className="wh-sr"> for the {code} note</span></a></p>
          ))}
          <p className="small h28-gap">A dash means no retirement is recorded. An independent is counted with the party they caucus with.</p>
          <p className="src"><b>Source</b><a href="https://www.senate.gov/senators/Class_III.htm" target="_blank" rel="noreferrer">U.S. Senate, Class III</a>, and the report linked beside each senator who is not running</p>
        </>
      ) : <NoData>The list of seats and who holds them is not ready yet.</NoData>}
    </Pane>
  );
}

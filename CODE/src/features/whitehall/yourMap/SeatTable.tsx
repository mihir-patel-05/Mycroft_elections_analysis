import { WebLink } from "@/components/WebLink";
import type { Side } from "@/features/simulator/model";
import { PARTY_NAMES } from "../format";
import { stateName } from "../map/places";
import { SENATE_SEAT_NOTES, SENATE_SEATS_2028, SENATE_SEATS_SOURCES } from "../seats2028";
import { PartyMark, SourceLine } from "../ui/parts";
import { UNITS } from "./picks";

/** Who holds each Senate seat up in 2028, and the viewer's pick for it. */
export function SeatTable({ picks }: { picks: Record<string, Side> }) {
  return (
    <details className="disc ym-gap">
      <summary>Who holds each seat now</summary>
      <div className="stack">
        <div className="tbl-box">
          <table className="tbl">
            <thead><tr><th>State</th><th>Senator now</th><th>Your pick</th></tr></thead>
            <tbody>
              {UNITS.senate.map((unit) => {
                const seat = SENATE_SEATS_2028[unit];
                const note = SENATE_SEAT_NOTES[unit];
                return (
                  <tr key={unit}>
                    <td><strong>{stateName(unit)}</strong></td>
                    <td>
                      <PartyMark party={seat.holder} label />{seat.senator}
                      {seat.retiring ? <> · <WebLink href={seat.retiring.source}>not running in 2028</WebLink></> : null}
                      {note ? <div className="small">{note.text} <WebLink href={note.source}>Source</WebLink></div> : null}
                    </td>
                    <td className="ym-pick">{picks[unit] ? <><PartyMark party={picks[unit]} />{PARTY_NAMES[picks[unit]]}</> : "Not called"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <SourceLine sources={SENATE_SEATS_SOURCES} />
      </div>
    </details>
  );
}

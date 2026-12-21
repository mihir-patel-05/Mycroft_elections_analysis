import { memo } from "react";
import { SENATE_INDEPENDENTS_NOTE, VICE_PRESIDENT } from "@/features/simulator/midterms/races2026";
import { INDEPENDENT_CAUCUS } from "@/features/war-room/results/nightExtras";
import { PARTY_PLURALS, timeEt } from "../format";
import { Pane, PartyMark } from "../ui/parts";
import type { ChamberSeats, Moment } from "./engine";
import { restOf, seatSentence } from "./words";

function Side({ party, seats }: { party: "D" | "R"; seats: ChamberSeats }) {
  const called = seats.called[party];
  const notUp = seats.notUp[party];
  return (
    <div className={`rp-side rp-${party}`}>
      <div className="rp-name"><PartyMark party={party} />{PARTY_PLURALS[party]}</div>
      <div className="mid">{called + notUp}</div>
      <div className="small">
        {notUp ? <><span className="num">{notUp}</span> not up + <span className="num">{called}</span> called</> : "called"}
        <br /><span className="num">{seats.leading[party]}</span> more ahead, not called
      </div>
    </div>
  );
}

/** One chamber: each side's seats, the seat bar with its majority line, and the seats that count for nobody. */
function Chamber({ name, seats, note }: { name: string; seats: ChamberSeats; note: string }) {
  const part = (count: number, className: string) => (count > 0 ? <span className={className} style={{ width: `${(count / seats.seats) * 100}%` }} /> : null);
  const decided = seats.called.D + seats.called.R + seats.called.O + seats.notUp.D + seats.notUp.R;
  const others = seats.called.O + seats.leading.O;
  return (
    <div className="stack rp-chamber">
      <div className="row rp-between"><h3 className="h3">{name}</h3><span className="small"><span className="num">{seats.majority}</span> for a majority{note}</span></div>
      <div className="rp-sides">
        <Side party="D" seats={seats} />
        <div className="rp-middle small"><span className="num">{seats.seats - decided}</span> not called</div>
        <Side party="R" seats={seats} />
      </div>
      {/* The middle of the bar is the majority line: the same distance from both ends. */}
      <div className="seatbar" role="img" aria-label={seatSentence(name, seats)}>
        {part(seats.notUp.D, "rp-keptD")}
        {part(seats.called.D, "rp-calledD")}
        {part(seats.leading.D, "hatch-d")}
        {part(seats.called.O, "rp-calledO")}
        <span className="rp-rest" />
        {part(seats.leading.R, "hatch-r")}
        {part(seats.called.R, "rp-calledR")}
        {part(seats.notUp.R, "rp-keptR")}
        <span className="maj" style={{ left: "50%" }} />
      </div>
      <p className="small rp-restline">
        {others > 0 ? <><PartyMark party="O" />Others: <span className="num">{seats.called.O}</span> called, <span className="num">{seats.leading.O}</span> ahead. </> : null}
        {restOf(seats).length ? <>Nobody ahead: {restOf(seats).map(([count, text], position) => <span key={text}>{position ? ", " : ""}<span className="num">{count}</span> {text}</span>)}.</> : null}
      </p>
    </div>
  );
}

/** The House, with its majority. */
export const HouseChamber = ({ seats }: { seats: ChamberSeats }) => <Chamber name="House" seats={seats} note="" />;
/** The Senate, with the vice president's tie-break in the words every seat count uses. */
export const SenateChamber = ({ seats }: { seats: ChamberSeats }) => (
  <Chamber name="Senate" seats={seats} note={`; the vice president (${VICE_PRESIDENT.party}) breaks a 50–50 tie`} />
);

/** What the seat bar's fills mean. */
export function SeatKey() {
  return (
    <div className="legend rp-legend">
      <span><i style={{ background: "var(--ink)" }} />Solid: called</span>
      <span><i className="rp-keptD" /><i className="rp-keptR" />Faint: Senate seats not up this year</span>
      <span><i className="hatch-bg rp-key-gap" />Hatched: ahead in the count, not called</span>
      <span><i className="rp-key-maj" />Majority line</span>
    </div>
  );
}

/** Who calls races, and how independents count. Nebraska's note only when someone other than D or R has a Senate seat. */
export function SeatSource({ senate }: { senate: ChamberSeats }) {
  return (
    <p className="src">
      Calls are civicAPI's. Whitehall does not call races. {SENATE_INDEPENDENTS_NOTE}
      {senate.called.O + senate.leading.O > 0 ? ` ${INDEPENDENT_CAUCUS["NE-SEN"].note}` : ""}
    </p>
  );
}

export const SeatCounts = memo(function SeatCounts({ moment }: { moment: Moment }) {
  const { senate, house } = moment;
  return (
    <Pane title={`Seats at ${timeEt(moment.at)}`}>
      <div className="cols">
        <HouseChamber seats={house} />
        <SenateChamber seats={senate} />
      </div>
      <SeatKey />
      <SeatSource senate={senate} />
    </Pane>
  );
});

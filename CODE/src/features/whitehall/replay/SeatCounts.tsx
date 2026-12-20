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

export const SeatCounts = memo(function SeatCounts({ moment }: { moment: Moment }) {
  const { senate, house } = moment;
  const nebraska = INDEPENDENT_CAUCUS["NE-SEN"];
  return (
    <Pane title={`Seats at ${timeEt(moment.at)}`}>
      <div className="cols">
        <Chamber name="House" seats={house} note="" />
        <Chamber name="Senate" seats={senate} note={`; the vice president (${VICE_PRESIDENT.party}) breaks a 50–50 tie`} />
      </div>
      <div className="legend rp-legend">
        <span><i style={{ background: "var(--ink)" }} />Solid: called</span>
        <span><i className="rp-keptD" /><i className="rp-keptR" />Faint: Senate seats not up this year</span>
        <span><i className="hatch-bg rp-key-gap" />Hatched: ahead in the count, not called</span>
        <span><i className="rp-key-maj" />Majority line</span>
      </div>
      <p className="src">
        Calls are civicAPI's. Whitehall does not call races. {SENATE_INDEPENDENTS_NOTE}
        {senate.called.O + senate.leading.O > 0 ? ` ${nebraska.note}` : ""}
      </p>
    </Pane>
  );
});

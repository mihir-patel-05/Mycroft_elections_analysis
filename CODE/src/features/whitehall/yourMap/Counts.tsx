import type { Side } from "@/features/simulator/model";
import { TOTAL_ELECTORAL_VOTES, VOTES_TO_WIN } from "@/features/simulator/electoralVotes";
import { SENATE_SEATS, SENATE_TO_CONTROL } from "@/features/simulator/midterms/races2026";
import { PARTY_PLURALS } from "../format";
import { SENATE_NOT_UP_2028, SENATE_NOT_UP_NOTE } from "../seats2028";
import { NoData, Pane, PartyMark } from "../ui/parts";
import type { Brush } from "./brushes";
import { countElectoral, countSenate, countStates, electoralVerdict, electoralWinner, isTie, leaders, senateVerdict } from "./count";
import { PARTY_OF, UNITS, type NominationMode, type YourMap } from "./picks";
import { Swatch } from "./Swatch";

/** What a viewer's picks add up to, one pane for each kind of map. */

function Two({ D, R, names }: { D: number; R: number; names: Record<Side, string> }) {
  const value = { D, R };
  return (
    <div className="ym-two">
      {(["D", "R"] as const).map((side) => (
        <div key={side}><div className="small"><PartyMark party={side} />{names[side]}</div><div className="big">{value[side]}</div></div>
      ))}
    </div>
  );
}
/** Democrats from the left, Republicans from the right, the middle undecided. The line is the halfway mark. */
function Bar({ D, R, toss = 0, total, label }: { D: number; R: number; toss?: number; total: number; label: string }) {
  const width = (value: number) => ({ width: `${(value / total) * 100}%` });
  return (
    <div className="seatbar ym-bar" role="img" aria-label={label}>
      <span style={{ ...width(D), background: "var(--dem)" }} />
      <span className="hatch-bg" style={width(toss)} />
      <span style={{ ...width(R), background: "var(--rep)", marginLeft: "auto" }} />
      <span className="maj" style={{ left: "50%" }} />
    </div>
  );
}

export function ElectoralPane({ map, nominees }: { map: YourMap; nominees: Record<Side, string | null> }) {
  const names = { D: nominees.D ?? "Democratic nominee", R: nominees.R ?? "Republican nominee" };
  const count = countElectoral(map.president);
  return (
    <Pane title="Your electoral count">
      <Two D={count.D} R={count.R} names={names} />
      <Bar D={count.D} R={count.R} toss={count.T} total={TOTAL_ELECTORAL_VOTES}
        label={`${names.D} ${count.D}, ${names.R} ${count.R}, toss-up ${count.T}, not called ${count.open}, of ${TOTAL_ELECTORAL_VOTES} electoral votes`} />
      <p className="small ym-ends"><span>{count.T} toss-up</span><span>{VOTES_TO_WIN} to win</span><span>{count.open} not called</span></p>
      <p className="ym-verdict">{electoralVerdict(count, nominees)}</p>
    </Pane>
  );
}

export function SenatePane({ map, onPresident }: { map: YourMap; onPresident: () => void }) {
  const count = countSenate(map.senate);
  const president = countElectoral(map.president);
  const winner = electoralWinner(president);
  return (
    <Pane title="Your Senate">
      <Two D={count.D} R={count.R} names={{ D: PARTY_PLURALS.D, R: PARTY_PLURALS.R }} />
      <Bar D={count.D} R={count.R} total={SENATE_SEATS} label={`Democrats ${count.D}, Republicans ${count.R}, not called ${count.open}, of ${SENATE_SEATS} seats`} />
      <p className="small ym-ends"><span>{count.called} of {UNITS.senate.length} called</span><span>{SENATE_TO_CONTROL} for a majority</span></p>
      <p className="ym-verdict">{senateVerdict(count, winner)}</p>
      <p className="small">
        A 50–50 Senate goes to the vice president's party. {winner ? `Your presidential map elects the ${winner === "D" ? "Democratic" : "Republican"} ticket.`
          : isTie(president) ? "Your presidential map is a 269 to 269 tie, so the Senate itself would choose the vice president."
            : "Your presidential map has not elected one yet."}{" "}
        <button type="button" className="lnk" onClick={onPresident}>Open the presidential map</button>
      </p>
      <p className="small">Both counts start with the seats that are not up: {SENATE_NOT_UP_2028.D} Democratic and {SENATE_NOT_UP_2028.R} Republican. {SENATE_NOT_UP_NOTE}</p>
    </Pane>
  );
}

export function NominationPane({ map, mode, brushes, onNominee, onPresident }: {
  map: YourMap; mode: NominationMode; brushes: Brush[]; onNominee: (brush: Brush) => void; onPresident: () => void;
}) {
  const won = countStates(map[mode], brushes.map((brush) => brush.id));
  const ahead = leaders(won);
  const total = UNITS[mode].length;
  const filled = Object.keys(map[mode]).length;
  const find = (key: string) => brushes.find((brush) => brush.id === key)!;
  const nominee = map.nominees[PARTY_OF[mode]];
  return (
    <Pane title="States won on your map">
      {won.length === 0 ? <NoData>No state filled in yet.</NoData> : (
        <ul className="ym-won">
          {won.map(({ key, states }) => {
            const brush = find(key);
            return (
              <li key={key}>
                <span><Swatch brush={brush} /><strong>{brush.label}</strong> <span className="small">{brush.tag}</span></span>
                <span className="num">{states} {states === 1 ? "state" : "states"}</span>
                <i aria-hidden="true"><i style={{ width: `${(states / total) * 100}%` }} /></i>
              </li>
            );
          })}
        </ul>
      )}
      <p className="small">{filled} of {total} filled in. The District of Columbia counts as a state here.</p>
      <p className="small"><strong>Delegates: not set yet.</strong> Neither party has settled how many delegates each state gets in 2028. Delegates choose the nominee, so winning the most states does not decide it. Territories vote too and are not on this map.</p>
      {ahead.length > 1 ? <p className="ym-verdict">{ahead.length} people are level on {won[0].states} {won[0].states === 1 ? "state" : "states"} each.</p> : null}
      <div className="row">
        {ahead.map((key) => (nominee === key
          ? <span key={key} className="ym-verdict">{find(key).label} is the nominee on your presidential map.</span>
          : find(key).unknown ? null : <button key={key} type="button" className="btn solid ym-wrap" onClick={() => onNominee(find(key))}>Make {find(key).label} the nominee</button>))}
        {nominee ? <button type="button" className="btn" onClick={onPresident}>Open the presidential map</button> : null}
      </div>
    </Pane>
  );
}

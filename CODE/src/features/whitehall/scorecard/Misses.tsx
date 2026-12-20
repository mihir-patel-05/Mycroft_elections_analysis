import { useState } from "react";
import { Link } from "react-router-dom";
import { raceLabel, raceTitle } from "@/features/war-room/raceCodes";
import type { SignalScore } from "../api/types";
import { PARTY_NAMES } from "../format";
import { racePath, replayPath } from "../paths";
import { Chip, NoData, Pane, PartyMark } from "../ui/parts";
import { favoured, finalMargin, type Scorecard } from "./scores";
import { Sources } from "./Sources";

const FIRST = 5;

function SignalMisses({ card, signal }: { card: Scorecard; signal: SignalScore }) {
  const [open, setOpen] = useState(false);
  const misses = card.misses.filter((miss) => miss.signal === signal.id);
  const shown = open ? misses : misses.slice(0, FIRST);
  const level = signal.calledRight.of - signal.calledRight.right - misses.length;
  const heading = `${signal.label}: ${misses.length} of ${signal.calledRight.of} called wrong${level > 0 ? `, and level in ${level}` : ""}`;
  return (
    <div className="stack sc-gap">
      <h3 className="h3">{heading}</h3>
      {misses.length === 0 ? <NoData>{signal.scored === 0 ? "Not scored at this cut-off." : "It never favoured a side that lost."}</NoData> : (
        <>
          <div className="tbl-box" role="region" aria-label={heading} tabIndex={0}>
            <table className="tbl sc-misses">
              <thead><tr><th scope="col">Race</th><th scope="col">Favoured</th><th scope="col">Who won</th><th scope="col">Final margin</th><th scope="col">Result</th><th scope="col">The night</th></tr></thead>
              <tbody>
                {shown.map((miss) => {
                  const race = card.races.find((item) => item.code === miss.code);
                  return (
                    <tr key={miss.code}>
                      <th scope="row"><Link to={racePath(miss.code)}>{raceLabel(miss.code)}</Link><div className="small">{raceTitle(miss.code)}</div></th>
                      <td><PartyMark party={miss.favoured} />{favoured(signal.type, miss.value, miss.favoured)}</td>
                      <td><PartyMark party={miss.winner} />{PARTY_NAMES[miss.winner]}{race?.winnerName ? <div className="small">{race.winnerName}</div> : null}</td>
                      <td className="num">{finalMargin(miss)}</td>
                      <td>{race ? <ResultChip certified={race.certified} /> : null}</td>
                      <td><Link to={replayPath(null, miss.code)} aria-label={`Replay the count in ${raceLabel(miss.code)}`}>Replay</Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="tbl-foot">
            <span className="small">Showing {shown.length} of {misses.length}, {signal.type === "market price" ? "highest price" : "largest lead"} first.</span>
            {misses.length > FIRST ? <button type="button" className="btn sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? `Show only ${FIRST}` : `Show all ${misses.length}`}</button> : null}
          </div>
          <Sources sources={[signal.source]} />
        </>
      )}
    </div>
  );
}

export const ResultChip = ({ certified }: { certified: boolean }) => <Chip kind={certified ? "solid" : "dot"}>{certified ? "Certified" : "Provisional"}</Chip>;

export function Misses({ card }: { card: Scorecard }) {
  return (
    <Pane title="Biggest misses">
      <p className="prose sc-gap">The races where each signal favoured one side most strongly and the other side won. The two lists are separate because a price and a poll lead can't be put in one order.</p>
      {card.signals.map((signal) => <SignalMisses key={signal.id} card={card} signal={signal} />)}
    </Pane>
  );
}

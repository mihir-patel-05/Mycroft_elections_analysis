import { Link } from "react-router-dom";
import { useScorecard } from "../api/client";
import type { RaceCode } from "../api/types";
import { PATHS } from "../paths";
import { Chip, NoData, Pane, PartyMark, ReadState, SourceLine } from "../ui/parts";
import { SIGNAL_ABOUT, signalOf, signalValue, whyNotScored } from "../scorecard/scores";
import { SignalSaid, Verdict } from "../scorecard/Verdict";
import "../scorecard/scorecard.css";

/** What the market and the polls said about this race at the cut-off, and how that ended. Never a forecast of ours. */
export function RaceSignals({ code }: { code: RaceCode }) {
  const read = useScorecard(2026, null);
  const card = read.data?.data;
  const scored = card?.available ? card : null;
  const race = scored?.races.find((item) => item.code === code);
  return (
    <Pane id="signals" title="Signals at the cut-off" actions={<Link className="btn sm" to={`${PATHS.scorecard}?race=${code}`}>Every race on the scorecard</Link>}>
      <div className="stack">
        <ReadState loading={read.isPending} error={read.error} what="the scorecard" retry={() => void read.refetch()} />
        {card?.available === false ? <NoData>{card.reason}</NoData> : null}
        {scored && !race ? <NoData>The scorecard has no entry for {code}.</NoData> : null}
        {scored && race ? (
          <>
            <p className="prose">What each signal last said before the first polls closed, at 6:00 PM ET on Nov 3, and whether the side it favoured won.</p>
            <div className="cols">
              {scored.signals.map((signal) => {
                const said = signalOf(race, signal.id);
                const reason = said ? null : whyNotScored(signal, code);
                return (
                  <div key={signal.id} className="rc-card stack">
                    <p className="eyebrow">{signal.label}</p>
                    {said ? (
                      <p className="row"><span className="mid"><PartyMark party={said.favours} label={signal.type === "market price"} />{signalValue(signal.type, said.value, said.favours)}</span><Verdict said={said} /></p>
                    ) : <><p className="row"><Chip kind="dash">Not scored</Chip></p><p className="small">{reason ?? "No reason was recorded."}</p></>}
                    {said ? <p className="small rc-said"><SignalSaid race={race} signal={signal} /></p> : null}
                    <p className="small">{SIGNAL_ABOUT[signal.id]}</p>
                    <SourceLine sources={[signal.source]} />
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
    </Pane>
  );
}

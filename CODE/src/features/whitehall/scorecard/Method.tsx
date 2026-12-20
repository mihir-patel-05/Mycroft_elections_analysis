/** The scoring rules in words, with a worked example for each. The API does the scoring. */
export function Method({ limitations }: { limitations: string[] }) {
  return (
    <section className="sc-method">
      <details className="disc">
        <summary>How this is calculated</summary>
        <div className="stack">
          <h3 className="h3">The three scores</h3>
          <ul className="rule-list sc-rules">
            <li>
              <p className="formula">Brier score = average of (price − outcome)²</p>
              <p>The price is read as a chance: 81¢ is 81%. The outcome is 1 if that side won and 0 if it lost. A 90¢ favourite that wins scores (0.90 − 1)² = 0.01. One that loses scores (0.90 − 0)² = 0.81. An even 50¢ always scores 0.25. Lower is better, and being confident and wrong costs the most.</p>
              <p>That is the whole rule for a race with two sides whose prices add to 100¢. When there are more sides, or the prices don't add to 100¢, we add up (price − outcome)² for every side, with anything left under 100¢ counted as "anyone else", and take half. With two sides that gives the same answer.</p>
            </li>
            <li>
              <p className="formula">Races called right = races where the favoured side won ÷ races scored</p>
              <p>This treats a 51¢ favourite and a 99¢ favourite the same, so read it beside the other scores.</p>
            </li>
            <li>
              <p className="formula">Average error = average of |poll margin − final margin|</p>
              <p>Both margins are between the same two candidates, as shares of all votes. If the polls averaged R+3.0 and the result was D+1.0, the error is 4.0 points. The direction of the miss doesn't matter.</p>
            </li>
          </ul>
          <p>A poll average says how far ahead a side is, not how likely it is to win, so it has no Brier score. A price says nothing about the margin, so it has no average error.</p>

          <h3 className="h3">Which races count</h3>
          <ul className="rule-list sc-rules">
            <li><b>The cut-off.</b> We use each signal's last value at or before the cut-off. A price must be from the 6 hours before it. A poll must have ended, and we must have seen it, by then.</li>
            <li><b>No value.</b> A race with no market, no recent price or no public polling is not scored for that signal. It is never counted as 0 or as wrong.</li>
            <li><b>Provisional results.</b> Until a state certifies a race, we score it on the locked count and mark it provisional. A certified count can change a score.</li>
            <li><b>Unopposed races.</b> There is no opponent to favour or beat, so they are not scored.</li>
            <li><b>Ranked choice.</b> The winner is whoever won after the final round.</li>
            <li><b>Runoffs.</b> The race is scored on the winner of the runoff, against what the signal said at the cut-off. Until we have that result, it is not scored.</li>
            <li><b>Independents and other parties.</b> They can be favoured and can win like anyone else. The final margin covers only the Democrat and the Republican, so it says nothing about an independent's lead. A race without both has no final margin.</li>
            <li><b>Ties.</b> A signal that is exactly level favours no one. The race is still scored, and it does not count as right. We never give a tie to a party.</li>
            <li><b>Race ratings.</b> We did not store them before the 2026 election, so they can't be scored.</li>
          </ul>

          {limitations.length > 0 ? (
            <>
              <h3 className="h3">Notes on this cut-off</h3>
              <ul className="rule-list sc-rules">{limitations.map((item) => <li key={item}>{item}</li>)}</ul>
            </>
          ) : null}

          <h3 className="h3">What this is not</h3>
          <p>None of this is a Whitehall forecast. Traders set the prices, pollsters ran the polls, and we averaged the polls. A market price is what people were paying, and a market with few trades can sit at an old price. One election is also a small test: the same party can beat its polls in many races at once, so these races are not hundreds of separate tests.</p>
        </div>
      </details>
    </section>
  );
}

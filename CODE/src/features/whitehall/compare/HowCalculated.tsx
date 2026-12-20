/** The rules behind every number on the screen. The formula is the API's own. */
export const HowCalculated = ({ formula }: { formula: string }) => (
  <details className="disc cmp-how">
    <summary>How this is calculated</summary>
    <div className="stack">
      <p className="formula">{formula}</p>
      <ul className="rule-list">
        <li><b>Margin</b> is the Democratic share minus the Republican share of all votes cast, including votes for everyone else.</li>
        <li><b>Swing</b> is the later margin minus the earlier one. Above zero is toward Democrats and below zero is toward Republicans. Less than 0.005 of a point counts as no change.</li>
        <li><b>The median swing</b> counts every place once, however many people live there.</li>
        <li><b>Different offices</b> can be compared, and the page says so. The candidates differ, so part of the change is about them.</li>
        <li><b>House districts</b> are compared only where the lines are the same in both elections. Compare by county to see across a redraw.</li>
        <li><b>Races without both a Democrat and a Republican</b> have no two-sided margin. They are left out and counted.</li>
        <li><b>Changed boundaries:</b> a county whose code doesn’t exist in both years is listed, not compared. Connecticut’s planning regions are the main case.</li>
        <li><b>Change in votes</b> is the percent change in votes cast, not a turnout rate.</li>
        <li><b>Provisional</b> results aren’t certified by the state yet and can still change.</li>
      </ul>
    </div>
  </details>
);

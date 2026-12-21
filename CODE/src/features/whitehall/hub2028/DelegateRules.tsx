import { Pane, PartyMark } from "../ui/parts";

const NOT_SET = "Not set yet";
const RULES = [
  {
    party: "D" as const, name: "Democratic", needed: NOT_SET,
    how: <>In proportion to the vote, among candidates with at least 15% (<a href="https://news.ballotpedia.org/2026/08/21/democratic-national-committee-votes-against-proposed-limitation-on-ranked-choice-voting-for-delegate-allocation/" target="_blank" rel="noreferrer">Ballotpedia, Aug 21, 2026</a>)</>,
  },
  { party: "R" as const, name: "Republican", needed: NOT_SET, how: NOT_SET },
];

/** What is known about how delegates are won. Counts and rules appear only with a source. */
export function DelegateRules() {
  return (
    <Pane title="Delegate rules">
      <div className="tbl-box">
        <table className="tbl h28-rules">
          <thead><tr><th>Party</th><th>Delegates to win</th><th>How states award them</th></tr></thead>
          <tbody>{RULES.map((rule) => <tr key={rule.party}><td><PartyMark party={rule.party} />{rule.name}</td><td>{rule.needed}</td><td>{rule.how}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="small h28-gap">Delegate counts and rules are added once they are published and we can link to them.</p>
    </Pane>
  );
}

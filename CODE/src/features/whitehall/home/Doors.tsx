import { Link } from "react-router-dom";
import { PATHS } from "../paths";
import { Pane } from "../ui/parts";

const DOORS = [
  { to: PATHS.replay, name: "Replay the night of Nov 3", line: "counts, calls and market prices as they came in, from the first polls closing to the last call." },
  { to: PATHS.compare, name: "Compare 2026 with earlier elections", line: "the swing in every state, district and county." },
  { to: PATHS.places, name: "Open a place", line: "every state, House district and county, with its results and its people." },
  { to: PATHS.scorecard, name: "Read the scorecard", line: "how market prices and polls did against the results." },
];

/** One plain line for each of the other tools. */
export function Doors() {
  return (
    <Pane title="Tools">
      <ul className="rule-list hm-doors">
        {DOORS.map(({ to, name, line }) => <li key={to}><Link to={to}>{name}</Link>: {line}</li>)}
      </ul>
    </Pane>
  );
}

import { stateName } from "../map/places";
import { Chip, NoData, Pane, SourceLine } from "../ui/parts";
import { anyRecorded, nextDeadlines, overdue, type StateCertification, type StateStanding } from "./certification";

const STANDINGS: Array<{ id: StateStanding; label: string; chip: "solid" | "outline" | "hatch"; why: string }> = [
  { id: "certified", label: "Certified", chip: "solid", why: "The state has certified every federal race on its ballot." },
  { id: "awaiting", label: "Awaiting certification", chip: "outline", why: "Counting is finished. The state has not certified yet." },
  { id: "open", label: "A race not settled", chip: "hatch", why: "Still counting, in a recount or contest, or waiting for a runoff." },
];
const dayOf = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const names = (rows: StateCertification[]) => rows.map((row) => stateName(row.state)).join(", ");

/** Which states have certified, and the next deadlines. Before anything is entered, it says so and shows no count. */
export function CertificationPane({ states, today }: { states: StateCertification[]; today: string }) {
  const recorded = anyRecorded(states);
  const certified = states.filter((row) => row.standing === "certified");
  const deadlines = nextDeadlines(states, today);
  const late = overdue(states, today);
  const latest = states.map((row) => row.certifiedAt).filter((at): at is string => at !== null).sort().pop() ?? null;
  const source = { name: "Official state certification pages, entered by Whitehall editors", url: null, asOf: latest };
  return (
    <Pane title="Certification by state" actions={<span className="small">Entered by our editors from each state's official page</span>}>
      {!recorded ? (
        <NoData>
          No certifications recorded yet. Every result here is unofficial until the state certifies it. When our editors enter a
          state's certification from its official page, it shows here with the date and a link.
        </NoData>
      ) : (
        <div className="split">
          <div className="main stack" style={{ gap: 14 }}>
            <div className="hm-states">
              {STANDINGS.map(({ id, label, chip, why }) => {
                const rows = states.filter((row) => row.standing === id);
                return (
                  <div key={id}>
                    <span className="mid num">{rows.length}</span>
                    <Chip kind={chip}>{label}</Chip>
                    <p className="small">{id === "open" && rows.length && rows.length <= 8 ? `${names(rows)}.` : why}</p>
                  </div>
                );
              })}
            </div>
            <p className="small" style={{ margin: 0 }}>To see this state by state, choose the Certification layer on the map above.</p>
          </div>
          <div className="side stack" style={{ gap: 12 }}>
            {certified.length ? (
              <div><span className="big num">{certified.length}</span> <b>of {states.length} states certified</b></div>
            ) : <p className="prose">No state has certified every federal race yet.</p>}
            <h3 className="eyebrow">Next deadlines</h3>
            {deadlines.length ? (
              <ul className="rule-list">
                {deadlines.map(({ date, states: rows }) => <li key={date}><strong className="num">{dayOf(date)}</strong> · {names(rows)}</li>)}
              </ul>
            ) : <p className="prose">No deadline ahead is recorded.</p>}
            {late.length ? <p className="prose">Past the deadline without a certification recorded: {names(late)}. These are never shown as certified.</p> : null}
            <SourceLine sources={[source]} />
          </div>
        </div>
      )}
    </Pane>
  );
}

import { fieldDates } from "@/features/polls/pollFormat";
import { asOfEt } from "../format";
import { Chip, Pane } from "../ui/parts";
import { CALENDAR, CHECKED_ON, type CalendarEntry } from "./calendar";

const when = ({ date, end }: CalendarEntry) => (date ? fieldDates(end ? date : null, end ?? date) : "Not set yet");

/** What happens next. A date nobody has set says so. */
export function CalendarPane() {
  return (
    <Pane id="calendar" title="Calendar">
      <ul className="rule-list h28-cal">
        {CALENDAR.map((entry) => (
          <li key={entry.what}>
            <span>{entry.date ? <span className="num">{when(entry)}</span> : <Chip kind="dash">Not set yet</Chip>}</span>
            <span>
              <strong>{entry.what}</strong>{entry.planned ? <> <Chip kind="dot" title="The party's calendar. The state still has to hold its primary then.">Party plan</Chip></> : null}
              <span className="small h28-note">{entry.note ? `${entry.note} ` : ""}{entry.source ? <a href={entry.source.url} target="_blank" rel="noreferrer">{entry.source.name}</a> : null}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="small h28-gap">"Party plan" is the date on the party's calendar. The DNC endorsed it on Aug 15, 2026; each state still has to hold its primary then. Checked {asOfEt(CHECKED_ON)}.</p>
    </Pane>
  );
}

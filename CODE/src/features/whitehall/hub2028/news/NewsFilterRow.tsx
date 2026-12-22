import type { ReactNode } from "react";
import type { Party } from "../../api/types";
import { PARTY_NAMES } from "../../format";
import { DAY_CHOICES, pastDays, TOPIC_NAMES, type NewsDays, type NewsFilters, type NewsPerson, type NewsTopic } from "./news";

const PARTIES: Party[] = ["D", "R", "O"];
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

export function NewsFilterRow({ filters, people, personName, status, change }: {
  filters: NewsFilters; people: NewsPerson[]; personName: string | null; status: ReactNode; change: (next: Partial<NewsFilters>) => void;
}) {
  // A link can name someone the list doesn't have. They still show as chosen, so the reader can choose again.
  const unlisted = filters.person !== null && !people.some((person) => person.key === filters.person);
  return (
    <div className="row h28-filters" role="group" aria-label="Filter the articles">
      <select className="sel" aria-label="Time" value={filters.days} onChange={(event) => change({ days: Number(event.target.value) as NewsDays })}>
        {DAY_CHOICES.map((days) => <option key={days} value={days}>{capital(pastDays(days))}</option>)}
      </select>
      <select className="sel" aria-label="Person" value={filters.person ?? ""} onChange={(event) => change({ person: event.target.value || null })}>
        <option value="">Everyone</option>
        {unlisted ? <option value={filters.person!}>{personName}</option> : null}
        {PARTIES.map((party) => {
          const own = people.filter((person) => person.party === party);
          return own.length ? <optgroup key={party} label={PARTY_NAMES[party]}>{own.map((person) => <option key={person.key} value={person.key}>{person.name}</option>)}</optgroup> : null;
        })}
      </select>
      <select className="sel" aria-label="Topic" value={filters.topic ?? ""} onChange={(event) => change({ topic: (event.target.value || null) as NewsTopic | null })}>
        <option value="">All topics</option>
        {Object.entries(TOPIC_NAMES).map(([topic, name]) => <option key={topic} value={topic}>{name}</option>)}
      </select>
      <label className="h28-check"><input type="checkbox" checked={filters.aboutOnly} onChange={(event) => change({ aboutOnly: event.target.checked })} />Only articles about 2028</label>
      <span className="small" role="status">{status}</span>
    </div>
  );
}

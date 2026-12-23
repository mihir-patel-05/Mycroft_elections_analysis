import { Link } from "react-router-dom";
import { STATE_NAMES } from "@/features/war-room/raceCodes";
import { news2028Enabled } from "@/lib/featureFlags";
import { webLink } from "@/lib/webLink";
import type { FieldCandidate, Party } from "../api/types";
import { PARTY_NAMES } from "../format";
import { personNewsPath } from "../paths";
import { PartyMark } from "../ui/parts";
import { groupField, statusSince } from "./field";
import { isPendingConnection, useNews2028 } from "./news/news";

function Person({ person, news }: { person: FieldCandidate; news: boolean }) {
  const since = statusSince(person);
  const link = webLink(person.sourceUrl);
  return (
    <li>
      <span className="h28-name">{person.name}</span>
      <span className="small">
        {[since, person.homeState ? STATE_NAMES[person.homeState] ?? person.homeState : "Home state not listed"].filter(Boolean).join(" · ")}
        {link ? <> · <a href={link} target="_blank" rel="noreferrer">Source<span className="wh-sr"> for {person.name}</span></a></> : null}
        {news ? <> · <Link to={personNewsPath(person.key)}>News<span className="wh-sr"> about {person.name}</span></Link></> : null}
      </span>
    </li>
  );
}

/** Everyone on one party's list, grouped by where their campaign stands. */
export function FieldParty({ candidates, party }: { candidates: FieldCandidate[]; party: Party }) {
  const groups = groupField(candidates, party);
  const news = useNews2028();
  // No links to a page that would only say it is waiting for its source.
  const newsReady = news2028Enabled && news.data !== undefined && !isPendingConnection(news);
  return (
    <div>
      <h3 className="h3"><PartyMark party={party} />{party === "O" ? "Other parties and independents" : PARTY_NAMES[party]}</h3>
      {groups.length ? groups.map((group) => (
        <div key={group.status} className="h28-group">
          <h4 className="eyebrow">{group.title} <span className="num">{group.people.length}</span></h4>
          <ul className="rule-list h28-people">{group.people.map((person) => <Person key={person.key} person={person} news={newsReady} />)}</ul>
        </div>
      )) : <p className="nodata h28-gap">Nobody is on this list yet.</p>}
    </div>
  );
}

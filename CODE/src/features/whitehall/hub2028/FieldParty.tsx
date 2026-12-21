import { STATE_NAMES } from "@/features/war-room/raceCodes";
import type { FieldCandidate, Party } from "../api/types";
import { PARTY_NAMES } from "../format";
import { PartyMark } from "../ui/parts";
import { groupField, statusSince, webLink } from "./field";

function Person({ person }: { person: FieldCandidate }) {
  const since = statusSince(person);
  const link = webLink(person.sourceUrl);
  return (
    <li>
      <span className="h28-name">{person.name}</span>
      <span className="small">
        {[since, person.homeState ? STATE_NAMES[person.homeState] ?? person.homeState : "Home state not listed"].filter(Boolean).join(" · ")}
        {link ? <> · <a href={link} target="_blank" rel="noreferrer">Source<span className="wh-sr"> for {person.name}</span></a></> : null}
      </span>
    </li>
  );
}

/** Everyone on one party's list, grouped by where their campaign stands. */
export function FieldParty({ candidates, party }: { candidates: FieldCandidate[]; party: Party }) {
  const groups = groupField(candidates, party);
  return (
    <div>
      <h3 className="h3"><PartyMark party={party} />{party === "O" ? "Other parties and independents" : PARTY_NAMES[party]}</h3>
      {groups.length ? groups.map((group) => (
        <div key={group.status} className="h28-group">
          <h4 className="eyebrow">{group.title} <span className="num">{group.people.length}</span></h4>
          <ul className="rule-list h28-people">{group.people.map((person) => <Person key={person.key} person={person} />)}</ul>
        </div>
      )) : <p className="nodata h28-gap">Nobody is on this list yet.</p>}
    </div>
  );
}

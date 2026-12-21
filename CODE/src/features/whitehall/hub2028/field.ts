import type { FieldCandidate, FieldStatus, Party } from "../api/types";
import { asOfEt } from "../format";

/** The same order and wording for every party. */
export const FIELD_GROUPS: Array<{ status: FieldStatus; title: string }> = [
  { status: "nominee", title: "Nominee" },
  { status: "declared", title: "Declared" },
  { status: "exploratory", title: "Exploring a run" },
  { status: "polled", title: "Polled, not declared" },
  { status: "withdrawn", title: "Withdrawn" },
];

/** One party's people by status, in the API's order (by last name). Groups with nobody are left out. */
export function groupField(candidates: FieldCandidate[], party: Party) {
  const own = candidates.filter((person) => person.party === party);
  return FIELD_GROUPS.map((group) => ({ ...group, people: own.filter((person) => person.status === group.status) })).filter((group) => group.people.length);
}

/** Links come from the admin list and from pollsters, so only web addresses are followed. */
export const webLink = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : null);

/** "Since Mar 4, 2027", "Date not known". A person who is only polled has no date to give. */
export function statusSince(person: FieldCandidate): string | null {
  if (person.status === "polled") return null;
  return person.statusDate ? asOfEt(person.statusDate) : "Date not known";
}

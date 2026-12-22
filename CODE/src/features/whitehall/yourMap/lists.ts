import type { Side } from "@/features/simulator/model";
import type { FieldCandidate, FieldStatus } from "../api/types";
import { nameProblem, samePerson, slugOf, tidyName } from "./names";
import type { NominationMode, YourMap } from "./picks";

/**
 * A viewer's own changes to each party's list of candidates. They belong to the map, not to the site: the list our
 * editors keep is never changed, and nobody else sees a change unless they open the map's link.
 */

/** Someone who can be picked. "added" is a person the viewer put on this map. */
export interface Person { key: string; name: string; party: Side; status: FieldStatus | "added" }

export const ADDED_LIMIT = 20;
const MODE_OF: Record<Side, NominationMode> = { D: "dem", R: "rep" };

/** The party's people on our own list, in its order. */
const ours = (field: FieldCandidate[] | null, side: Side) => (field ?? []).filter((person): person is FieldCandidate & { party: Side } => person.party === side);

/** Our list, then the people added, with those taken off still in it: a person's place, and so their colour, doesn't move when someone else goes. */
export function everyoneFor(map: YourMap, field: FieldCandidate[] | null, side: Side): Array<Person & { removed: boolean }> {
  const { added, removed } = map.lists[side];
  const listed = ours(field, side);
  return [
    ...listed.map(({ key, name, party, status }) => ({ key, name, party, status, removed: removed.includes(key) })),
    // Someone added by hand who has since joined our list is shown once, as our list has them.
    ...added.map((name) => ({ key: slugOf(name), name, party: side, status: "added" as const, removed: false })).filter((person) => !listed.some((other) => other.key === person.key)),
  ];
}
/** Everyone a viewer can pick for a party. */
export const peopleFor = (map: YourMap, field: FieldCandidate[] | null, side: Side): Person[] => everyoneFor(map, field, side).filter((person) => !person.removed);

const withList = (map: YourMap, side: Side, list: Partial<YourMap["lists"][Side]>): YourMap =>
  ({ ...map, lists: { ...map.lists, [side]: { ...map.lists[side], ...list } } });

export type Added = { map: YourMap; key: string; name: string; back: boolean } | { problem: string };
/** Adds a name to a party's list. Naming someone who was taken off puts them back. */
export function addPerson(map: YourMap, field: FieldCandidate[] | null, side: Side, typed: string): Added {
  const name = tidyName(typed);
  const problem = nameProblem(name);
  if (problem) return { problem };
  const everyone = everyoneFor(map, field, side);
  const same = everyone.find((person) => person.key === slugOf(name)) ?? everyone.find((person) => samePerson(person.name, name));
  if (same?.removed) return { map: putBack(map, side, same.key), key: same.key, name: same.name, back: true };
  if (same) return { problem: `${same.name} is already on this list.` };
  const { added } = map.lists[side];
  if (added.length >= ADDED_LIMIT) return { problem: `You can add up to ${ADDED_LIMIT} people to each party. Remove one you added first.` };
  return { map: withList(map, side, { added: [...added, name] }), key: slugOf(name), name, back: false };
}

/** Takes someone off a party's list, with the states and the nomination they had: nobody off the list can hold a pick. */
export function removePerson(map: YourMap, field: FieldCandidate[] | null, side: Side, key: string): YourMap {
  const mode = MODE_OF[side];
  const { added, removed } = map.lists[side];
  return withList({
    ...map,
    [mode]: Object.fromEntries(Object.entries(map[mode]).filter(([, pick]) => pick !== key)),
    nominees: { ...map.nominees, [side]: map.nominees[side] === key ? null : map.nominees[side] },
  }, side, {
    added: added.filter((name) => slugOf(name) !== key),
    removed: ours(field, side).some((person) => person.key === key) && !removed.includes(key) ? [...removed, key].sort() : removed,
  });
}
export const putBack = (map: YourMap, side: Side, key: string): YourMap =>
  withList(map, side, { removed: map.lists[side].removed.filter((other) => other !== key) });

/** What removing someone also undoes, in words: "2 states cleared". */
export function heldBy(map: YourMap, side: Side, key: string) {
  return { states: Object.values(map[MODE_OF[side]]).filter((pick) => pick === key).length, nominee: map.nominees[side] === key };
}

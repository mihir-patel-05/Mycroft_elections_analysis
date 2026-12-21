/** People the national primary polls ask about who are not on the admin's list. Pure: the service reads the polls. */
import { isOtherAnswer } from '../../services/polls/race-match.js';
import { samePerson, slugOf } from './names.js';

/** How far back a poll counts, by the day it ended. */
export const POLL_WINDOW_DAYS = 90;
/** With fewer polls than this, one pollster's list of names would decide who is shown, so nobody is added. */
export const MIN_POLLS = 3;

export type MajorParty = 'D' | 'R';
export const POLL_SUBJECTS: Record<MajorParty, string> = { D: '2028 Democratic', R: '2028 Republican' };

export interface PrimaryPoll { party: MajorParty; choices: string[] }
export interface PolledPerson { key: string; name: string; party: MajorParty }

/** Everyone named in at least half of a party's polls, under the spelling most polls use. */
function frequentNames(polls: PrimaryPoll[]): Array<{ name: string; share: number }> {
  if (polls.length < MIN_POLLS) return [];
  const people: Array<{ spellings: Map<string, number>; polls: number }> = [];
  for (const { choices } of polls) {
    const counted = new Set<(typeof people)[number]>();
    for (const raw of choices) {
      const choice = raw.trim();
      if (!slugOf(choice) || isOtherAnswer(choice)) continue;
      let person = people.find(({ spellings }) => [...spellings.keys()].some((spelling) => samePerson(spelling, choice)));
      if (!person) people.push(person = { spellings: new Map(), polls: 0 });
      person.spellings.set(choice, (person.spellings.get(choice) ?? 0) + 1);
      // A poll that lists someone twice still counts once.
      if (!counted.has(person)) person.polls += 1;
      counted.add(person);
    }
  }
  return people.filter((person) => person.polls * 2 >= polls.length).map((person) => ({
    name: [...person.spellings].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'en'))[0][0],
    share: person.polls / polls.length,
  }));
}

/**
 * `listed` is every name on the admin's list, declined included: the admin's entry always wins. Someone in both
 * parties' polls goes under the party whose polls name them more often; on a tie they are left out, since neither
 * party has the better claim.
 */
export function polledPeople(polls: PrimaryPoll[], listed: readonly string[]): PolledPerson[] {
  const found = (['D', 'R'] as const).flatMap((party) => frequentNames(polls.filter((poll) => poll.party === party)).map((person) => ({ ...person, party })));
  return found
    .filter((person) => !listed.some((name) => samePerson(name, person.name)))
    .filter((person) => !found.some((other) => other.party !== person.party && samePerson(other.name, person.name) && other.share >= person.share))
    .map(({ name, party }) => ({ key: slugOf(name), name, party }));
}

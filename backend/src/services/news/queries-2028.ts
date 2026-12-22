/**
 * The 2028 presidential race's news searches (docs/plans/news_feature_planning.md 4.1), built from the list of who is
 * running. Everyone gets the same template, and both parties the same words, so no name or party is searched harder.
 */
import type { FieldCandidate } from '../../features/presidential-field/contracts.js';

export type SearchPerson = Pick<FieldCandidate, 'key' | 'name' | 'party' | 'status'>;

export interface ElectionSearch {
  kind: 'person' | 'party' | 'race';
  /** Null for searches about the race as a whole. */
  party: SearchPerson['party'] | null;
  person: SearchPerson | null;
  /** As sent to Google News, with its time window. */
  query: string;
}

/** What must appear beside a name. "strict" finds fewer articles about someone's day job. */
export const PERSON_TEMPLATES = {
  broad: '(2028 OR presidential)',
  strict: '(2028 OR "presidential run" OR "presidential primary")',
} as const;
export type PersonTemplate = keyof typeof PERSON_TEMPLATES;

const PARTY_SEARCHES = ['2028 {PARTY} presidential primary', '{PARTY} nominee 2028'];
const PARTY_WORDS = [['D', 'Democratic'], ['R', 'Republican']] as const;
const RACE_SEARCHES = ['2028 presidential election', '2028 presidential poll', '2028 primary calendar', '2028 convention'];

/** People who withdrew are not searched for. People who said no are already missing from the public list. */
export function buildElectionSearches(field: readonly SearchPerson[], options: { days?: number; template?: PersonTemplate } = {}): ElectionSearch[] {
  const { days = 1, template = 'broad' } = options;
  const recent = (query: string) => `${query} when:${days}d`;
  return [
    ...field.filter((person) => person.status !== 'withdrawn').map((person): ElectionSearch => ({
      kind: 'person', party: person.party, person, query: recent(`"${person.name.replace(/"/g, '')}" ${PERSON_TEMPLATES[template]}`),
    })),
    ...PARTY_SEARCHES.flatMap((search) => PARTY_WORDS.map(([party, word]): ElectionSearch => ({
      kind: 'party', party, person: null, query: recent(search.replace('{PARTY}', word)),
    }))),
    ...RACE_SEARCHES.map((search): ElectionSearch => ({ kind: 'race', party: null, person: null, query: recent(search) })),
  ];
}

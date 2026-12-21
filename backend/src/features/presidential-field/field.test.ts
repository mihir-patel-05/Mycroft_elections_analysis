import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FecRateLimitedError } from '../../config/fec-client.js';
import { newYorkDay } from '../../services/signal-archive/archive.js';
import { createBody, updateBody } from './contracts.js';
import { compareByLastName, nameFromFec, samePerson, slugOf } from './names.js';
import { polledPeople, type PrimaryPoll } from './polled.js';
import { fecSuggestions, SuggestionsUnavailableError, suggestionsFrom, type FecReader } from './suggestions.js';

test('a key comes from the name, the same however the initials are written', () => {
  for (const [name, key] of [
    ['Jane Q. Doe', 'jane-q-doe'], ['J.D. Alder', 'jd-alder'], ['J. D. Alder', 'jd-alder'], ['JD Alder', 'jd-alder'], ['J D Alder', 'jd-alder'],
    ['Zoë Núñez', 'zoe-nunez'], ["Ann O'Birch", 'ann-obirch'], ['Ann O’Birch', 'ann-obirch'], ['Ana Cedar-Elm', 'ana-cedar-elm'],
    ['Sam Fir Jr.', 'sam-fir-jr'], ['李', ''], ['...', ''],
  ]) assert.equal(slugOf(name), key, name);
});

test('one person under two spellings, but not a father and a son', () => {
  assert.ok(samePerson('J.D. Alder', 'JD Alder'));
  assert.ok(samePerson('Jane Q. Doe', 'Jane Doe'));
  assert.ok(samePerson('Ana Cedar-Elm', 'Ana Cedar Elm'));
  assert.ok(!samePerson('Sam Fir', 'Sam Fir Jr.'));
  assert.ok(!samePerson('Sam Fir', 'Tom Fir'));
  assert.ok(!samePerson('Fir', 'Sam Fir'));
  assert.ok(!samePerson('', ''));
});

test('names sort by last name, then first', () => {
  const names = ['Zed Alder', 'Chris Van Birch', 'Sam Fir Jr.', 'Ann Fir', 'Bo Cedar'];
  assert.deepEqual(names.sort(compareByLastName), ['Zed Alder', 'Bo Cedar', 'Ann Fir', 'Sam Fir Jr.', 'Chris Van Birch']);
});

test('FEC names become readable names', () => {
  for (const [fec, name] of [
    ['ALDER, JD', 'JD Alder'], ['ALDER, AJ', 'AJ Alder'], ['DOE, JANE Q MRS.', 'Jane Q. Doe'], ['FIR, SAM T JR.', 'Sam T. Fir Jr.'],
    ['FIR, SAM, JR', 'Sam Fir Jr.'], ['FIR III, SAM', 'Sam Fir III'], ["O'BIRCH, ANN", "Ann O'Birch"], ['CEDAR-ELM, ANA', 'Ana Cedar-Elm'],
    ['MCPINE, AL', 'Al McPine'], ['VAN BIRCH, CHRIS', 'Chris Van Birch'],
  ]) assert.equal(nameFromFec(fec), name, fec);
});

const good = { name: 'Jane Doe', party: 'D', status: 'DECLARED', sourceUrl: 'https://example.com/news' };
const refused = (change: object) => !createBody.safeParse({ ...good, ...change }).success;

test('a new entry is checked before it is saved', () => {
  const parsed = createBody.parse({ ...good, name: '  Jane   Doe ', homeState: 'pa', statusDate: '', notes: ' ', fecCandidateId: 'p80000001' });
  assert.deepEqual(parsed, { ...good, cycle: 2028, homeState: 'PA', statusDate: null, notes: null, fecCandidateId: 'P80000001' });
  for (const field of ['name', 'party', 'status', 'sourceUrl']) assert.ok(refused({ [field]: undefined }), `${field} is needed`);
  for (const change of [
    { name: '' }, { name: '...' }, { name: 'DOE, JANE' }, { name: 'x'.repeat(101) }, { party: 'DEM' }, { status: 'declared' },
    { sourceUrl: 'javascript:alert(1)' }, { sourceUrl: 'ftp://example.com' }, { sourceUrl: 'example.com' }, { sourceUrl: 'https://' }, { sourceUrl: `https://example.com/${'x'.repeat(1000)}` },
    { homeState: 'ZZ' }, { homeState: 'Pennsylvania' }, { homeState: 'constructor' }, { fecCandidateId: 'S6OH00001' }, { notes: 'x'.repeat(1001) },
    { cycle: 2024 }, { key: 'my-key' }, { extra: true },
  ]) assert.ok(refused(change), JSON.stringify(change).slice(0, 80));
  assert.ok(!refused({ name: 'Sam Fir, Jr.' }));
});

test('a status date is a real day, no later than today in New York', () => {
  for (const statusDate of ['2026-02-30', '2026-13-01', '12/01/2026', '0202-01-01', '2026-1-1', '2999-01-01']) assert.ok(refused({ statusDate }), statusDate);
  assert.ok(!refused({ statusDate: newYorkDay(new Date()) }));
  assert.ok(refused({ statusDate: newYorkDay(new Date(Date.now() + 86_400_000)) }));
});

test('a change needs something in it, and cannot set the key or the year', () => {
  for (const body of [{}, { key: 'new' }, { cycle: 2028 }, { name: null }, { sourceUrl: '' }]) assert.ok(!updateBody.safeParse(body).success, JSON.stringify(body));
  assert.deepEqual(updateBody.parse({ notes: '' }), { notes: null });
});

const poll = (party: 'D' | 'R', ...choices: string[]): PrimaryPoll => ({ party, choices });

test('polled people are in at least half of their party\'s polls, and never on the admin\'s list', () => {
  const polls = [
    poll('D', 'JD Alder', 'Bo Cedar', 'Undecided', 'Other'), poll('D', 'J.D. Alder', 'Bo Cedar', 'Undecided', 'Other'),
    poll('D', 'JD Alder', 'Ann Fir', 'Undecided', 'Other'), poll('D', 'Undecided', 'Other', 'Dot Elm', 'Dot Elm'),
    poll('R', 'Rae Pine'), poll('R', 'Rae Pine'),
  ];
  // Exactly half counts, being listed twice in one poll counts once, and two Republican polls are too few.
  assert.deepEqual(polledPeople(polls, []), [{ key: 'jd-alder', name: 'JD Alder', party: 'D' }, { key: 'bo-cedar', name: 'Bo Cedar', party: 'D' }]);
  assert.deepEqual(polledPeople(polls, ['J. D. Alder', 'Bo Q. Cedar']), []);
  assert.deepEqual(polledPeople([...polls, poll('R', 'Rae Pine')], ['JD Alder', 'Bo Cedar']), [{ key: 'rae-pine', name: 'Rae Pine', party: 'R' }]);
  assert.deepEqual(polledPeople([], []), []);
});

test('someone in both parties\' polls goes where they are named more, and nowhere on a tie; swapping the parties swaps the answer', () => {
  const swap = (polls: PrimaryPoll[]) => polls.map((item) => ({ ...item, party: item.party === 'D' ? 'R' as const : 'D' as const }));
  const more = [poll('D', 'Sam Fir'), poll('D', 'Sam Fir'), poll('D', 'Sam Fir'), poll('R', 'Sam Fir'), poll('R', 'Sam Fir'), poll('R', 'Ann Oak')];
  assert.deepEqual(polledPeople(more, []).map((person) => person.party), ['D']);
  assert.deepEqual(polledPeople(swap(more), []).map((person) => person.party), ['R']);
  const tie = more.map((item) => ({ ...item, choices: ['Sam Fir'] }));
  assert.deepEqual(polledPeople(tie, []), []);
});

const filer = (id: number, name: string, rest = {}) => ({
  candidate_id: `P8000000${id}`, name, party: 'IND', party_full: 'INDEPENDENT', candidate_inactive: false, has_raised_funds: true, first_file_date: '2026-01-27', ...rest,
});
const answering = (results: ReturnType<typeof filer>[], pages = 1): FecReader => ({
  get: async () => ({ data: { results, pagination: { count: results.length, pages, per_page: 100 } } }),
});

test('FEC suggestions leave out people already listed, inactive filers and those with no money raised', () => {
  const found = suggestionsFrom([
    filer(1, 'FIR, SAM', { party: 'DEM', party_full: 'DEMOCRATIC PARTY' }), filer(2, 'ALDER, JD', { party: 'REP' }), filer(3, 'CEDAR, BO'),
    filer(4, 'ELM, DOT', { candidate_inactive: true }), filer(5, 'OAK, ANN', { has_raised_funds: false }), filer(6, 'PINE, RAE'),
  ], [{ name: 'J.D. Alder', fecCandidateId: null }, { name: 'Robert Cedar', fecCandidateId: 'P80000003' }]);
  assert.deepEqual(found.map((person) => [person.name, person.party]), [['Sam Fir', 'D'], ['Rae Pine', 'O']]);
  assert.deepEqual(found[0], {
    name: 'Sam Fir', fecName: 'FIR, SAM', party: 'D', partyName: 'DEMOCRATIC PARTY', fecCandidateId: 'P80000001', firstFiled: '2026-01-27',
    sourceUrl: 'https://www.fec.gov/data/candidate/P80000001/',
  });
});

test('an FEC lookup that cannot be answered says why', async () => {
  const code = (expected: string) => (error: unknown) => error instanceof SuggestionsUnavailableError && error.code === expected;
  const failing = (error: unknown): FecReader => ({ get: async () => { throw error; } });
  const logged = console.error;
  console.error = () => {};
  try {
    await assert.rejects(fecSuggestions(2028, [], { fec: answering([]), hasKey: false }), code('NOT_CONFIGURED'));
    await assert.rejects(fecSuggestions(2028, [], { fec: failing(new FecRateLimitedError(new Date())), hasKey: true }), code('RATE_LIMITED'));
    await assert.rejects(fecSuggestions(2028, [], { fec: failing({ response: { status: 403 } }), hasKey: true }), code('NOT_CONFIGURED'));
    await assert.rejects(fecSuggestions(2028, [], { fec: failing(new Error('timeout')), hasKey: true }), code('FAILED'));
  } finally {
    console.error = logged;
  }
  const { filed, truncated } = await fecSuggestions(2028, [], { fec: answering([filer(1, 'FIR, SAM')], 2), hasKey: true });
  assert.deepEqual([filed, truncated], [1, true]);
});

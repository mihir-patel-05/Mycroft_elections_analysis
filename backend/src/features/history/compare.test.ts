import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { comparePlace, decidingRace, marginOf, roundPoints, summarize, swingOf, type PlaceChecks, type RaceCandidate, type RaceResult, type Tally } from './compare.js';
import { COUNTY_NAMES } from './county-names.js';
import { savedResults2026 } from './fixtures/saved-results.js';
import { candidateName, partyLabel } from './labels.js';
import { countyChanged, parsePlace, placeExists, placeName } from './places.js';
import { REDREW_FOR_2026, linesOf, onEarlierLines, sameLines } from './redistricting.js';
import { countyRaces, results2026 } from './results-2026.js';

const OK: PlaceChecks = { sameLines: true, countyChanged: false, fromContest: true, toContest: true };
const tally = (d: number, r: number, o = 0): Tally => ({ d, r, o, total: d + r + o });
const candidate = (party: RaceCandidate['party'], votes: number | null, writeIn = false): RaceCandidate => ({ name: party, party, partyLabel: party, votes, writeIn });
const race = (candidates: RaceCandidate[], more: Partial<RaceResult> = {}): RaceResult => ({
  placeId: 'PA-07', state: 'PA', code: 'PA-07', special: false, stage: 'general', candidates, provisional: false, notes: [],
  total: candidates.some((item) => item.votes === null) ? null : candidates.reduce((sum, item) => sum + item.votes!, 0),
  ...more,
});
const contested = (d: number, r: number, more?: Partial<RaceResult>) => race([candidate('D', d), candidate('R', r)], more);

test('swing is the later margin minus the earlier one, in points of all votes', () => {
  assert.equal(marginOf(tally(50, 40, 10)), 10);
  assert.equal(marginOf(tally(45, 45, 10)), 0, 'a tie goes to nobody');
  assert.equal(swingOf(tally(50, 40, 10), tally(45, 50, 5)), -15);
  assert.equal(marginOf(null), null);
  assert.equal(marginOf(tally(0, 0)), null, 'no votes is not a tie');
  assert.equal(marginOf(tally(0, 0, 10)), null, 'nor is a race neither party got a vote in');
  assert.equal(swingOf(null, tally(1, 2)), null, 'missing is not zero');
});

test('rounding never turns a lead into a tie', () => {
  assert.equal(roundPoints(12.345678), 12.3457);
  assert.equal(roundPoints(0), 0);
  assert.ok(roundPoints(0.00001) > 0);
  assert.ok(roundPoints(-0.00001) < 0);
});

test('swapping the two parties flips every sign and changes nothing else', () => {
  const swap = (item: RaceResult): RaceResult => ({ ...item, candidates: item.candidates.map((one) => ({ ...one, party: one.party === 'D' ? 'R' : one.party === 'R' ? 'D' : 'O' })) });
  const pairs: Array<[RaceResult[], RaceResult[]]> = [
    [[contested(51, 49)], [contested(48, 52)]],
    [[contested(333, 334)], [contested(334, 333)]],
    [[contested(5, 5)], [contested(7, 9)]],
    [[race([candidate('D', 10)])], [contested(7, 9)]],
    [[race([candidate('R', 10), candidate('O', 4)])], [contested(7, 9)]],
    [[race([candidate('R', null)])], [contested(7, 9)]],
    [[contested(3, 4), contested(9, 1)], [contested(7, 9)]],
  ];
  const flip = (value: number | null) => (value ? -value : value);
  for (const [from, to] of pairs) {
    const plain = comparePlace(summarize(from), summarize(to), OK);
    const mirror = comparePlace(summarize(from.map(swap)), summarize(to.map(swap)), OK);
    assert.deepEqual([mirror.status, mirror.marginFrom, mirror.marginTo, mirror.swing], [plain.status, flip(plain.marginFrom), flip(plain.marginTo), flip(plain.swing)]);
  }
});

test('every reason a place is not compared, in order', () => {
  const good = summarize([contested(51, 49)]);
  const alone = summarize([race([candidate('D', 10)])]);
  const status = (from = good as typeof good | undefined, to = good as typeof good | undefined, checks: Partial<PlaceChecks> = {}) => {
    const result = comparePlace(from, to, { ...OK, ...checks });
    assert.equal(result.swing !== null, result.status === 'compared', 'a swing is given only for a place that is compared');
    return result.status;
  };
  assert.equal(status(), 'compared');
  assert.equal(status(good, alone), 'unopposed');
  assert.equal(comparePlace(undefined, good, OK).status, 'no-result');
  assert.equal(comparePlace(undefined, alone, OK).status, 'no-result');
  assert.equal(comparePlace(undefined, good, { ...OK, fromContest: false }).status, 'no-contest');
  assert.equal(status(good, good, { countyChanged: true }), 'boundaries-changed');
  assert.equal(status(good, alone, { sameLines: false }), 'redrawn');
  // Both parties ran, but here nobody voted for either.
  assert.equal(comparePlace(summarize([race([candidate('D', 0), candidate('R', 0), candidate('O', 3)])]), good, OK).status, 'no-result');
});

test('races add up, and a missing count is never a smaller total', () => {
  assert.deepEqual(summarize([contested(3, 4), contested(5, 1)]), { tally: tally(8, 5), state: 'counted', provisional: false });
  // Votes for write-ins nobody listed are in the total, so they count as other.
  assert.deepEqual(summarize([contested(3, 4, { total: 10 })]).tally, tally(3, 4, 3));
  assert.deepEqual(summarize([contested(3, 4), race([candidate('D', null), candidate('R', null)])]), { tally: null, state: 'no-result', provisional: false });
  assert.deepEqual(summarize([contested(3, 4), race([candidate('D', null)])]), { tally: null, state: 'unopposed', provisional: false }, 'unopposed and never counted');
  // One race without both parties rules out the sum, but its votes are still known.
  assert.deepEqual(summarize([contested(3, 4), race([candidate('R', 6), candidate('O', 1)])]), { tally: tally(3, 10, 1), state: 'unopposed', provisional: false });
  assert.equal(summarize([race([candidate('D', 5), candidate('R', 1, true)])]).state, 'unopposed', 'a write-in is not an opponent on the ballot');
  assert.equal(summarize([contested(1, 2, { unusable: 'mixed rounds' })]).state, 'no-result');
  assert.equal(summarize([contested(1, 2), contested(1, 2, { provisional: true })]).provisional, true);
  assert.equal(summarize([]).state, 'no-result');
});

test('the runoff decides the seat, and the regular race comes before a special one', () => {
  const general = contested(1, 2);
  const runoff = contested(2, 1, { stage: 'runoff' });
  const special = contested(5, 1, { special: true });
  const specialRunoff = contested(6, 1, { special: true, stage: 'runoff' });
  assert.equal(decidingRace([general, runoff, special, specialRunoff]), runoff);
  assert.equal(decidingRace([special, general]), general);
  assert.equal(decidingRace([special, specialRunoff]), specialRunoff);
  assert.equal(decidingRace([]), undefined);
});

test('a district is the same only when nobody redrew it', () => {
  assert.equal(sameLines('PA', 2022, 2024), true);
  assert.equal(sameLines('PA', 2024, 2026), true);
  assert.equal(sameLines('NC', 2022, 2024), false);
  assert.equal(sameLines('TX', 2024, 2026), false);
  assert.equal(sameLines('PA', 2020, 2022), false, 'every state redraws after a census');
  assert.equal(sameLines('PA', 2016, 2018), false);
  assert.equal(sameLines('OH', 2016, 2018), true);
  assert.equal(sameLines('PA', 2022, 2016), sameLines('PA', 2016, 2022), 'either way round');
  assert.equal(sameLines('OH', 1992, 1994), false, 'we have not checked the lines before 2002');
  assert.equal(sameLines('WY', 1976, 2026, true), true, 'one seat is the whole state');
  assert.equal(onEarlierLines('PA-07', 2022, 2026), false);
  assert.equal(onEarlierLines('PA-07', 2020, 2026), true);
  assert.equal(onEarlierLines('WY-00', 1976, 2026), false);
  assert.equal(onEarlierLines('MT-00', 2020, 2026), true, 'one seat became two');
  assert.equal(linesOf(2022), linesOf(2026));
  assert.notEqual(linesOf(2020), linesOf(2022));
  assert.notEqual(linesOf(1992), linesOf(1994), 'nothing before 2002 matches');
});

test('the states that redrew for 2026 are the ones the map draws', () => {
  const map = JSON.parse(readFileSync(new URL('../../../../CODE/src/features/election-monitor/map/redistricting-2026.json', import.meta.url), 'utf8')) as { states: Record<string, unknown> | Array<string | { state: string }> };
  const codes = Array.isArray(map.states) ? map.states.map((item) => (typeof item === 'string' ? item : item.state)) : Object.keys(map.states);
  assert.deepEqual([...REDREW_FOR_2026].sort(), codes.sort());
});

test('places have names, and only real ids are places', () => {
  assert.equal(placeName(parsePlace('PA-07')!), 'Pennsylvania District 7');
  assert.equal(placeName(parsePlace('AK-00')!), 'Alaska at-large');
  assert.equal(placeName(parsePlace('22071')!), 'Orleans Parish');
  assert.equal(placeName(parsePlace('24510')!), 'Baltimore city');
  assert.equal(placeName(parsePlace('24005')!), 'Baltimore County');
  assert.equal(placeName(parsePlace('02020')!), 'Anchorage Municipality');
  assert.equal(parsePlace('DC')?.kind, 'state');
  for (const id of ['pa', 'ZZ', 'DC-00', 'PA-7', '99001', '4210', '', '72001', 'constructor', 'toString', '__proto__']) assert.equal(parsePlace(id), null, id);
});

test('a well-formed id that was never a place is known from memory', () => {
  const exists = (id: string) => placeExists(parsePlace(id)!);
  for (const id of ['PA', 'DC', 'PA-17', 'PA-25', 'NY-39', 'AK-00', 'MT-02', '42101', '51515', '09110']) assert.equal(exists(id), true, id);
  for (const id of ['PA-26', 'WY-02', 'TX-39', '01000', '56999', '09100']) assert.equal(exists(id), false, id);
});

test('every place in the past results files exists', () => {
  const folder = new URL('../../../../CODE/public/data/past-results/', import.meta.url);
  for (const name of readdirSync(folder).filter((file) => /^(house|president)-\d{4}\.json$/.test(file))) {
    const ids = readFileSync(new URL(name, folder), 'utf8').match(/"(\d{5}|[A-Z]{2}-\d{2})"/g) ?? [];
    for (const id of new Set(ids.map((quoted) => quoted.slice(1, -1)))) {
      const place = parsePlace(id);
      assert(place && placeExists(place), `${name} has ${id}`);
    }
  }
});

test('every county in the files has a name', () => {
  const folder = new URL('../../../../CODE/public/data/past-results/', import.meta.url);
  const codes = [2000, 2004, 2008, 2012, 2016, 2020, 2024].flatMap((year) => Object.keys((JSON.parse(readFileSync(new URL(`president-${year}.json`, folder), 'utf8')) as { counties: object }).counties));
  assert.deepEqual([...new Set(codes)].filter((fips) => !COUNTY_NAMES.has(fips)), []);
});

test('counties that changed are marked, and Connecticut only when its codes did', () => {
  const side = (year: number, ...codes: string[]) => ({ year, codes: new Set(codes) });
  assert.equal(countyChanged('08014', side(2000), side(2004, '08014')), true);
  assert.equal(countyChanged('08013', side(2000), side(2004)), true, 'Boulder lost land to Broomfield');
  assert.equal(countyChanged('08014', side(2004), side(2008)), false);
  assert.equal(countyChanged('51515', side(2012), side(2016)), true);
  assert.equal(countyChanged('09001', side(2020, '09001'), side(2024, '09001')), false);
  assert.equal(countyChanged('09001', side(2020, '09001'), side(2028, '09190')), true);
  assert.equal(countyChanged('09190', side(2020, '09001'), side(2028, '09190')), true);
  assert.equal(countyChanged('42101', side(2020, '09001'), side(2028, '09190')), false);
});

test('names and parties read the way people write them', () => {
  assert.equal(candidateName('JOSEPH R BIDEN JR'), 'Joseph R Biden Jr');
  assert.equal(candidateName('MITCH MCCONNELL'), 'Mitch McConnell');
  assert.equal(candidateName("BETO O'ROURKE"), "Beto O'Rourke");
  assert.equal(candidateName('Catherine Cortez Masto'), 'Catherine Cortez Masto');
  assert.equal(candidateName('ANDR\u00c3\u0089 CARSON'), 'André Carson');
  assert.equal(candidateName('ANDRé CARSON'), 'André Carson');
  assert.equal(candidateName('\\LUKE" MIXON"'), 'Luke Mixon');
  assert.equal(candidateName('INDER ??ANDY?? SONI'), 'Inder "Andy" Soni');
  assert.equal(candidateName('ALL OTHER CANDIDATES'), 'All other candidates');
  assert.equal(partyLabel('D', 'DEMOCRAT', false), 'Democratic');
  assert.equal(partyLabel('R', 'REPUBLICAN, CONSERVATIVE', false), 'Republican, Conservative');
  assert.equal(partyLabel('O', '', false), 'Other or not recorded');
  assert.equal(partyLabel('O', '', true), 'Write-in');
});

test('2026 comes through with its counties, runoffs and unopposed races told apart', () => {
  const results = results2026(savedResults2026())!;
  const find = (code: string) => results.house.races.find((item) => item.code === code)!;
  assert.equal(results.house.races.length, 6);
  assert.deepEqual(results.house.toRunoff, ['LA-05']);
  assert.ok(results.house.missingCounties.includes('IN-02'), 'St. Joseph County is missing from the count');
  assert.equal(results.isMockData, false);
  assert.equal(results.senate.races.find((item) => item.code === 'FL-SEN')!.special, true);
  assert.ok(results.house.races.every((item) => item.provisional));

  // Unopposed and never counted: 0 votes is not a result.
  assert.equal(find('FL-10').total, null);
  assert.deepEqual(summarize([find('FL-10')]), { tally: null, state: 'unopposed', provisional: true });
  // Idaho's Senate race had no Democrat.
  assert.equal(summarize([results.senate.races.find((item) => item.code === 'ID-SEN')!]).state, 'unopposed');

  const county = (fips: string) => countyRaces(results.house.counties.filter((item) => item.placeId === fips));
  // Orange County, FL is split, and one part was unopposed.
  assert.deepEqual(county('12095').map((item) => item.code), ['FL-09', 'FL-10']);
  assert.equal(summarize(county('12095')).state, 'unopposed');
  // Nobody lives in the bit of Jefferson County, CO that CO-01 has.
  assert.equal(results.house.counties.filter((item) => item.placeId === '08059').length, 2);
  assert.deepEqual(county('08059').map((item) => item.code), ['CO-07']);

  // Certified on the state's own totals, while its counties are still the feed's.
  const delaware = savedResults2026().filter((item) => item.data!.contest.officeType === 'US_SENATE' && item.data!.contest.jurisdiction.stateCode === 'DE');
  delaware[0].data!.certificationState = 'CERTIFIED';
  const certified = results2026(delaware)!.senate;
  assert.deepEqual([certified.races[0].provisional, certified.counties[0].provisional], [false, true]);
  assert.equal(results2026([]), null);
});

test('a 2026 runoff an editor records decides the race, and its counties keep the first round', () => {
  const louisiana = () => savedResults2026().filter((item) => item.data!.contest.districtCode === '05' && item.data!.contest.jurisdiction.stateCode === 'LA');
  // The first round certified, with no runoff recorded yet.
  const waiting = louisiana();
  waiting[0].data!.finalStatus!.status = 'CERTIFIED';
  waiting[0].data!.certificationState = 'CERTIFIED';
  assert.deepEqual([results2026(waiting)!.house.toRunoff, results2026(waiting)!.house.inRunoff], [['LA-05'], []]);

  const decided = louisiana();
  const data = decided[0].data!;
  const pair = [...data.candidateResults].sort((a, b) => b.votes - a.votes).slice(0, 2);
  data.certificationState = 'CERTIFIED';
  data.finalStatus = {
    ...data.finalStatus!, status: 'CERTIFIED',
    runoff: { sourceUrl: 'https://example.test/runoff', results: pair.map((item, i) => ({ candidateId: item.candidateId, candidacyId: item.candidacyId, votes: i ? 70_000 : 60_000, isWinner: i === 1 })) },
  };
  const { races, counties, contests, toRunoff, inRunoff } = results2026(decided)!.house;
  assert.deepEqual([contests, toRunoff, inRunoff], [1, [], ['LA-05']]);
  assert.deepEqual(races.map((item) => item.stage).sort(), ['general', 'runoff']);
  const chosen = decidingRace(races)!;
  assert.deepEqual([chosen.stage, chosen.total, chosen.provisional, chosen.candidates.map((item) => item.votes)], ['runoff', 130_000, false, [70_000, 60_000]]);
  assert.equal(races.find((item) => item.stage === 'general')!.total, data.totalVotes, 'the first round is untouched');
  assert.match(races.find((item) => item.stage === 'general')!.notes[0], /first round/);
  assert.ok(counties.length > 0 && counties.every((item) => item.stage === 'general' && /first round/.test(item.notes[0])));
});

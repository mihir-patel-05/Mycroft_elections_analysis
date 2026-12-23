/** Puts the past and 2026 side by side for /elections, /compare and /places/:id. */
import { envelope, type SourceNote } from '../../utils/v1-http.js';
import {
  COMPARE_STATUSES, comparePlace, decidingRace, isUnopposed, marginOf, missingParty, roundPoints, summarize,
  type CompareStatus, type RaceResult, type Summary,
} from './compare.js';
import { GeographySchema, type CompareData, type CompareRow, type ElectionInfo, type ElectionsData, type PlaceData, type PlaceElection } from './contracts.js';
import { loadFacts } from './facts.js';
import type { PastOffice } from './past-file.js';
import { pastElections, pastHouseRacesIn, pastRaces, pastRacesAt, type Db, type PastRaceGroup } from './past-results.js';
import { STATE_NAMES, countiesOf, countyChanged, countyState, isState, parsePlace, placeName, type Geography, type Place } from './places.js';
import { linesOf, onEarlierLines, sameLines } from './redistricting.js';
import { CURRENT_YEAR, countyRaces, type Results2026 } from './results-2026.js';

export interface HistoryDeps {
  db: Db;
  /** The 2026 results, or null when none can be shown. Counties are a much larger read, so they're asked for. */
  current: (options: { counties: boolean }) => Promise<Results2026 | null>;
  acsYear: number;
}

/** The request can't be answered as asked. The message goes to the reader. */
export class HistoryInputError extends Error {}

/** The Census's latest districts are the 119th Congress's, elected in 2024. */
const FACTS_LINES_YEAR = 2024;
const OFFICE_WORDS = { president: 'President', senate: 'Senate', house: 'House' } as const;
const OFFICE_ORDER: PastOffice[] = ['president', 'senate', 'house'];
const list = new Intl.ListFormat('en', { type: 'conjunction' });

const electionId = (year: number, office: PastOffice) => `${year}-${office}`;
const label = (year: number, office: PastOffice) => `${year} ${OFFICE_WORDS[office]}`;

/* ------------------------------------------ elections ------------------------------------------ */

function current2026(results: Results2026): ElectionInfo[] {
  return (['senate', 'house'] as const).flatMap((office): ElectionInfo[] => {
    const { races, contests, withCounties } = results[office];
    if (!races.length) return [];
    return [{
      id: electionId(CURRENT_YEAR, office),
      year: CURRENT_YEAR,
      office,
      label: label(CURRENT_YEAR, office),
      geographies: ['state', ...(office === 'house' ? ['district' as const] : []), ...(withCounties ? ['county' as const] : [])],
      status: races.some((race) => race.provisional) ? 'provisional' : 'final',
      source: results.source,
      ...(office === 'house' ? { lines: linesOf(CURRENT_YEAR) } : {}),
      hasReplay: true,
      hasScorecard: true,
      ...(withCounties ? { note: `${withCounties} of ${contests} races have county results.` } : {}),
    }];
  });
}

export interface Elections { elections: ElectionInfo[]; results: Results2026 | null }

/** Every election with a result, newest first. */
export async function loadElections(deps: HistoryDeps): Promise<Elections> {
  const [past, results] = await Promise.all([pastElections(deps.db), deps.current({ counties: true })]);
  const elections = past.map(({ office, year, geographies, source }): ElectionInfo => ({
    id: electionId(year, office),
    year,
    office,
    label: label(year, office),
    // A state's House total is its districts added up.
    geographies: office === 'house' ? ['state', ...geographies] : geographies,
    status: 'final',
    source,
    ...(office === 'house' ? { lines: linesOf(year) } : {}),
    hasReplay: false,
    hasScorecard: false,
    ...(office === 'president' && geographies.includes('county') ? { note: 'Alaska reports president by state house district, so it has no county results.' } : {}),
  }));
  elections.push(...(results ? current2026(results) : []));
  elections.sort((a, b) => b.year - a.year || OFFICE_ORDER.indexOf(a.office) - OFFICE_ORDER.indexOf(b.office));
  return { elections, results };
}

const uniqueSources = (sources: Array<SourceNote | null | undefined>) =>
  [...new Map(sources.flatMap((source) => (source ? [[`${source.name}|${source.asOf}`, source] as const] : []))).values()];

export function electionsAnswer({ elections, results }: Elections) {
  return envelope<ElectionsData>({ elections }, {
    sources: uniqueSources(elections.map((election) => election.source)),
    limitations: elections.some((election) => election.status === 'provisional') ? ['2026 results are provisional until every state certifies.'] : [],
    isMockData: results?.isMockData ?? false,
  });
}

/* ------------------------------------------- compare ------------------------------------------- */

export interface CompareRequest { from: ElectionInfo; to: ElectionInfo; geography: Geography; state: string | null }

/** Checks /compare's parameters against the elections we hold. Throws `HistoryInputError` with the reason. */
export function parseCompare(query: Record<string, unknown>, elections: ElectionInfo[]): CompareRequest {
  const text = (name: string) => {
    const value = query[name];
    if (value === undefined || value === '') return null;
    if (typeof value !== 'string') throw new HistoryInputError(`Give ${name} once.`);
    return value;
  };
  const election = (name: 'from' | 'to') => {
    const id = text(name);
    if (!id) throw new HistoryInputError(`Give ${name}, an election such as 2024-president.`);
    const found = elections.find((item) => item.id === id);
    if (!found) throw new HistoryInputError(`We have no election "${id.slice(0, 40)}" for ${name}. /api/v1/elections lists the ones we have.`);
    return found;
  };
  const [from, to] = [election('from'), election('to')];
  if (from.id === to.id) throw new HistoryInputError('Give two different elections.');
  if (from.year > to.year) throw new HistoryInputError(`from must be the earlier election, and ${from.label} is later than ${to.label}.`);
  const geography = GeographySchema.safeParse(text('geography'));
  if (!geography.success) throw new HistoryInputError('geography must be state, district or county.');
  for (const item of [from, to]) {
    if (!item.geographies.includes(geography.data)) {
      throw new HistoryInputError(`We have no ${item.label} results by ${geography.data}. We have them by ${list.format(item.geographies)}.`);
    }
  }
  const state = text('state');
  if (state && !isState(state)) throw new HistoryInputError('state must be a two-letter code in capitals, such as PA.');
  return { from, to, geography: geography.data, state };
}

interface Side {
  election: ElectionInfo;
  places: Map<string, Summary>;
  /** Every race behind this side, the ones not used included. */
  races: RaceResult[];
  used: RaceResult[];
  onBallot: (state: string) => boolean;
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

const byPlace = (races: RaceResult[]) => groupBy(races, (race) => race.placeId);
/** The race that decided each seat, out of every round and special race there. */
const deciding = (races: RaceResult[]) => [...byPlace(races).values()].flatMap((group) => decidingRace(group) ?? []);

async function loadSide(deps: HistoryDeps, election: ElectionInfo, geography: Geography, state: string | null): Promise<Side> {
  const { office, year } = election;
  const here = (race: RaceResult) => !state || race.state === state;
  const houseByState = office === 'house' && geography === 'state';
  let races: RaceResult[];
  let used: RaceResult[];
  if (year === CURRENT_YEAR && office !== 'president') {
    const results = (await deps.current({ counties: geography === 'county' }))?.[office];
    races = (results?.[geography === 'county' ? 'counties' : 'races'] ?? []).filter(here);
    used = geography === 'county' ? [...byPlace(races).values()].flatMap(countyRaces) : deciding(races);
  } else {
    races = await pastRaces(deps.db, office, year, houseByState ? 'district' : geography, state);
    used = deciding(races);
  }
  const groups = groupBy(used, (race) => (houseByState ? race.state : race.placeId));
  const places = new Map([...groups].map(([id, group]) => [id, summarize(group)] as const));
  const senate = new Set(races.map((race) => race.state));
  return {
    election,
    places,
    races,
    used,
    onBallot: (code) => (office === 'president' ? true : office === 'house' ? code !== 'DC' : senate.has(code)),
  };
}

/** Every place the two sides could cover, so one with no result is still a row that says so. */
function placesToCompare(from: Side, to: Side, geography: Geography, state: string | null): Place[] {
  const ids = new Set([...from.places.keys(), ...to.places.keys()]);
  if (geography === 'state') {
    for (const code of Object.keys(STATE_NAMES)) {
      if (from.onBallot(code) || to.onBallot(code) || code !== 'DC') ids.add(code);
    }
  }
  if (geography === 'county') for (const fips of countiesOf('AK')) ids.add(fips);
  return [...ids].flatMap((id) => {
    const place = parsePlace(id);
    return place && (!state || place.state === state) ? [place] : [];
  }).sort((a, b) => a.id.localeCompare(b.id));
}

function limitationsOf({ from, to, geography, state }: CompareRequest, sides: Side[], rows: CompareRow[], counts: Record<CompareStatus, number>, results: Results2026 | null): string[] {
  const notes: string[] = [];
  const here = (codes: string[]) => (state ? codes.filter((code) => code.startsWith(`${state}-`)) : codes);
  for (const { election, races, used } of sides) {
    const { year, office } = election;
    if (year === CURRENT_YEAR && results && office !== 'president') {
      if (election.status === 'provisional') notes.push(`${election.label} results are provisional until every state certifies.`);
      const info = results[office];
      if (geography === 'county') {
        const [missing, inRunoff] = [here(info.missingCounties), here(info.inRunoff)];
        notes.push(`${info.withCounties} of ${info.contests} ${election.label} races have county results.`);
        if (missing.length) notes.push(`These ${election.label} races are missing some counties or some of their votes: ${list.format(missing)}.`);
        if (inRunoff.length) notes.push(`${election.label}: a runoff decided ${list.format(inRunoff)}, but the county numbers here are the first round's.`);
      }
      const toRunoff = here(info.toRunoff);
      if (toRunoff.length) notes.push(`${list.format(toRunoff)} ${toRunoff.length === 1 ? 'goes' : 'go'} to a runoff. The numbers here are the first round's.`);
    }
    const unusable = races.filter((race) => race.unusable).map((race) => race.code ?? race.placeId);
    if (unusable.length) notes.push(`${election.label}: our source mixed up two rounds of voting in ${list.format(unusable)}, so we show no result there.`);
    if (geography !== 'county') {
      const runoffs = used.filter((race) => race.stage === 'runoff').map((race) => race.code ?? race.placeId);
      if (runoffs.length) notes.push(`${election.label}: ${list.format(runoffs)} went to a runoff, and we use the runoff.`);
      const twice = [...byPlace(races).values()].filter((group) => group.some((race) => race.special) && group.some((race) => !race.special)).map((group) => group[0].code ?? group[0].placeId);
      if (twice.length) notes.push(`${election.label}: ${list.format(twice)} also had a special election, and we use the regular one.`);
    }
  }
  if (from.office !== to.office) notes.push('These are different offices, so part of the difference is the candidates, not voters changing their minds.');
  if (counts.unopposed) {
    notes.push('"Unopposed" also covers places where only one of the two major parties had a candidate.');
    if (geography === 'state' && sides.some((side) => side.election.office === 'house')) {
      notes.push('A state\'s House totals are its districts added up. When a party skipped any of them we show the totals we have but no swing.');
    }
  }
  if (geography !== 'county') {
    const thirdAhead = (tally: CompareRow['from']) => tally !== null && tally.o > Math.min(tally.d, tally.r);
    const places = rows.filter((row) => row.status === 'compared' && (thirdAhead(row.from) || thirdAhead(row.to))).map((row) => row.place);
    if (places.length) notes.push(`In ${list.format(places)}, candidates outside the two major parties got more votes than one of the two, so the margin between the parties says less there.`);
  }
  if (counts.redrawn) notes.push('A House district is compared only when we can confirm its lines are the same in both years.');
  if (geography === 'county' && (!state || state === 'AK') && sides.some((side) => side.election.office === 'president')) notes.push('Alaska reports president by state house district, so its boroughs have no result.');
  return [...new Set(notes)];
}

export async function compareAnswer(deps: HistoryDeps, request: CompareRequest) {
  const { from, to, geography, state } = request;
  const current = from.year === CURRENT_YEAR || to.year === CURRENT_YEAR;
  const [fromSide, toSide, facts, results] = await Promise.all([
    loadSide(deps, from, geography, state),
    loadSide(deps, to, geography, state),
    loadFacts(deps.db, geography, deps.acsYear, { state }),
    current ? deps.current({ counties: geography === 'county' }) : null,
  ]);
  const codes = { from: { year: from.year, codes: new Set(fromSide.places.keys()) }, to: { year: to.year, codes: new Set(toSide.places.keys()) } };
  const counts = Object.fromEntries(COMPARE_STATUSES.map((status) => [status, 0])) as Record<CompareStatus, number>;

  const rows = placesToCompare(fromSide, toSide, geography, state).map((place): CompareRow => {
    // One seat for the whole state in both years. With one seat in only one of them, the lines did change.
    const atLarge = place.id.endsWith('-00') && codes.from.codes.has(place.id) && codes.to.codes.has(place.id);
    const result = comparePlace(fromSide.places.get(place.id), toSide.places.get(place.id), {
      sameLines: geography !== 'district' || sameLines(place.state, from.year, to.year, atLarge),
      countyChanged: geography === 'county' && countyChanged(place.id, codes.from, codes.to),
      fromContest: fromSide.onBallot(place.state),
      toContest: toSide.onBallot(place.state),
    });
    counts[result.status]++;
    const sameAsCensus = geography !== 'district' || sameLines(place.state, FACTS_LINES_YEAR, to.year, atLarge);
    return { place: place.id, name: placeName(place), state: place.state, ...result, facts: (sameAsCensus && facts?.byPlace.get(place.id)) || null };
  });

  const [earlier, later] = from.year === to.year ? [from.label, to.label] : [String(from.year), String(to.year)];
  return envelope<CompareData>({
    from,
    to,
    geography,
    differentOffices: from.office !== to.office,
    formula: `Margin = Democratic share minus Republican share of all votes cast. Swing = ${later} margin minus ${earlier} margin. Above zero is toward Democrats, below zero is toward Republicans.`,
    rows,
    counts,
    factsSource: facts?.source ?? null,
  }, {
    sources: uniqueSources([from.source, to.source, facts?.source]),
    limitations: limitationsOf(request, [fromSide, toSide], rows, counts, results),
    isMockData: results?.isMockData ?? false,
  });
}

/* -------------------------------------------- places -------------------------------------------- */

const SUMMARY_STATUS = { counted: 'ok', unopposed: 'unopposed', 'no-result': 'no-result' } as const;
const sentence = (notes: string[]) => (notes.length ? { note: `${[...new Set(notes)].join('. ').replace(/\.+$/, '')}.` } : {});

/** One race, with everyone who ran in it. */
function raceEntry(election: ElectionInfo, race: RaceResult, earlierLines = false): PlaceElection {
  const summary = summarize([race]);
  const missing = election.office !== 'president' && !isUnopposed(race) ? missingParty(race) : null;
  const margin = marginOf(summary.tally);
  return {
    election,
    // Only 2026 races have a page.
    raceCode: election.year === CURRENT_YEAR ? race.code : null,
    special: race.special,
    stage: race.stage,
    tally: summary.tally,
    margin: margin === null ? null : roundPoints(margin),
    candidates: race.candidates.map(({ name, party, partyLabel, votes, writeIn }) => ({
      name,
      party,
      partyLabel,
      votes,
      pct: votes === null || !race.total ? null : roundPoints((votes / race.total) * 100),
      ...(writeIn ? { writeIn } : {}),
    })),
    status: SUMMARY_STATUS[summary.state],
    provisional: summary.provisional,
    earlierLines,
    ...sentence([...race.notes, ...(missing ? [missing] : []), ...(earlierLines ? ['On earlier district lines'] : [])]),
  };
}

/** Several races added up: a state's House districts, or the parts of a county that's split between districts. */
function sumEntry(election: ElectionInfo, races: RaceResult[], wholeState: boolean): PlaceElection {
  const summary = summarize(races);
  const margin = marginOf(summary.tally);
  const codes = races.map((race) => race.code!).sort();
  const oneSided = races.filter((race) => missingParty(race)).map((race) => race.code!).sort();
  return {
    election,
    raceCode: null,
    special: false,
    stage: 'general',
    tally: summary.tally,
    margin: margin === null ? null : roundPoints(margin),
    candidates: [],
    status: SUMMARY_STATUS[summary.state],
    provisional: summary.provisional,
    earlierLines: false,
    ...sentence([
      wholeState ? `All ${races.length} House races added up` : `Votes here in ${list.format(codes)}, added up`,
      ...(oneSided.length ? [`One of the two major parties had no candidate in ${list.format(oneSided)}`] : []),
      ...races.flatMap((race) => race.notes.map((note) => `${race.code}: ${note}`)),
    ]),
  };
}

/** Throws `HistoryInputError` when the id can't be a place. */
export function parsePlaceId(id: string): Place {
  const place = parsePlace(id);
  if (!place) throw new HistoryInputError('A place is a state (PA), a House district (PA-07, or AK-00 for a state with one) or a county\'s five-digit FIPS code (42101).');
  return place;
}

/** The race that decided the seat first, in the order `decidingRace` picks it. */
const raceOrder = (a: RaceResult, b: RaceResult) => Number(a.special) - Number(b.special) || Number(b.stage === 'runoff') - Number(a.stage === 'runoff');

/** Null when we hold no result for the place. */
export async function placeAnswer(deps: HistoryDeps, place: Place, { elections, results }: Elections) {
  const { id, kind, state } = place;
  const [past, house, facts] = await Promise.all([
    pastRacesAt(deps.db, id),
    kind === 'state' ? pastHouseRacesIn(deps.db, state) : Promise.resolve<PastRaceGroup[]>([]),
    // Census districts are the ones elected in 2024, so a state that redrew since has no facts for today's.
    kind === 'district' && onEarlierLines(id, FACTS_LINES_YEAR, CURRENT_YEAR) ? null : loadFacts(deps.db, kind, deps.acsYear, { state, id }),
  ]);
  const info = new Map(elections.map((election) => [election.id, election]));
  const entries: PlaceElection[] = [];
  const add = (office: PastOffice, year: number, build: (election: ElectionInfo) => PlaceElection[]) => {
    const election = info.get(electionId(year, office));
    if (election) entries.push(...build(election));
  };

  for (const { office, year, races } of past) {
    add(office, year, (election) => [...races].sort(raceOrder).map((race) => raceEntry(election, race, kind === 'district' && onEarlierLines(id, year, CURRENT_YEAR))));
  }
  for (const { year, races } of house) add('house', year, (election) => [sumEntry(election, deciding(races), true)]);
  if (results) {
    const [senate, districts] = kind === 'county'
      ? [results.senate.counties.filter((race) => race.placeId === id), countyRaces(results.house.counties.filter((race) => race.placeId === id))]
      : [results.senate.races.filter((race) => race.placeId === id), results.house.races.filter((race) => (kind === 'state' ? race.state === state : race.placeId === id))];
    const each = (races: RaceResult[]) => (election: ElectionInfo) => [...races].sort(raceOrder).map((race) => raceEntry(election, race));
    if (senate.length) add('senate', CURRENT_YEAR, each(senate));
    if (districts.length) {
      // A district lists each round. A state adds up the rounds that decided its seats, and a split county its parts.
      const single = kind === 'district' || (kind === 'county' && districts.length === 1);
      add('house', CURRENT_YEAR, single ? each(districts) : (election) => [sumEntry(election, kind === 'state' ? deciding(districts) : districts, kind === 'state')]);
    }
  }
  if (!entries.length) return null;
  entries.sort((a, b) => b.election.year - a.election.year || OFFICE_ORDER.indexOf(a.election.office) - OFFICE_ORDER.indexOf(b.election.office));

  const placeFacts = facts?.byPlace.get(id) ?? null;
  const factsSource = placeFacts && facts ? facts.source : null;

  return envelope<PlaceData>({ place: { id, kind, name: placeName(place), state }, elections: entries, facts: placeFacts, factsSource }, {
    sources: uniqueSources([...entries.map((entry) => entry.election.source), factsSource]),
    limitations: entries.some((entry) => entry.provisional) ? ['2026 results are provisional until the state certifies.'] : [],
    isMockData: Boolean(results?.isMockData && entries.some((entry) => entry.election.year === CURRENT_YEAR)),
  });
}

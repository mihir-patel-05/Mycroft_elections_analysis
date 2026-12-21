/**
 * Reads one file of past results (CODE/public/data/past-results/<office>-<year>.json, built by
 * CODE/scripts/build-past-results.mjs from MIT Election Lab's CSVs) into rows for `historical_results`.
 * Anything unexpected in the file is refused here, before the database is touched.
 */
import { z } from 'zod';
import { STATE_FIPS_TO_POSTAL } from '../../services/census/census-client.js';

export type PastOffice = 'president' | 'senate' | 'house';
export type PartyLetter = 'D' | 'R' | 'O';
export const PAST_OFFICES: readonly PastOffice[] = ['president', 'senate', 'house'];

/** The county files give only one number for everyone who isn't a Democrat or a Republican. */
export const ALL_OTHERS = 'ALL OTHER CANDIDATES';

const STATES = new Set(Object.values(STATE_FIPS_TO_POSTAL).filter((code) => code !== 'PR'));
const Votes = z.number().int().min(0).max(2_147_483_647);
const Triple = z.tuple([Votes, Votes, Votes]);
const StateCode = z.string().refine((code) => STATES.has(code), 'not a state or DC');

const Candidate = z.strictObject({
  name: z.string().min(1),
  party: z.enum(['D', 'R', 'O']),
  partyDetailed: z.string(),
  votes: Votes.nullable(),
  writein: z.literal(true).optional(),
});
const Race = z.strictObject({
  special: z.boolean(),
  stage: z.enum(['GEN', 'RUNOFF']),
  heldIn: z.number().int().optional(),
  unofficial: z.literal(true).optional(),
  firstRound: z.literal(true).optional(),
  status: z.literal('unopposed').optional(),
  candidates: z.array(Candidate).min(1),
});
const Year = z.number().int();
const PresidentFile = z.strictObject({
  office: z.literal('president'),
  year: Year,
  candidates: z.strictObject({ D: z.string().min(1), R: z.string().min(1) }),
  states: z.record(StateCode, z.strictObject({ votes: Triple, others: z.array(z.tuple([z.string().min(1), z.string(), Votes])) })),
  // Absent before 2000: MIT's state file has no counties, and no counties is not the same as counties with no votes.
  counties: z.record(z.string().regex(/^\d{5}$/), Triple).optional(),
});
const SenateFile = z.strictObject({ office: z.literal('senate'), year: Year, states: z.record(StateCode, z.array(Race).min(1)) });
const HouseFile = z.strictObject({ office: z.literal('house'), year: Year, districts: z.record(z.string().regex(/^[A-Z]{2}-\d{2}$/), z.array(Race).min(1)) });
export const PastFileSchema = z.discriminatedUnion('office', [PresidentFile, SenateFile, HouseFile]);
export type PastFile = z.infer<typeof PastFileSchema>;
export type PastRace = z.infer<typeof Race>;

export class PastFileError extends Error {}

/** A row of `historical_results` before it has a source, a run and a file. */
export interface PastRow {
  office: 'PRESIDENT' | 'SENATE' | 'HOUSE';
  year: number;
  geography: 'STATE' | 'DISTRICT' | 'COUNTY';
  placeId: string;
  stateCode: string;
  stage: 'GENERAL' | 'RUNOFF';
  special: boolean;
  candidateName: string;
  party: PartyLetter;
  partyDetail: string;
  votes: number | null;
  isWriteIn: boolean;
  isUnopposed: boolean;
  isUnofficial: boolean;
  isFirstRound: boolean;
  heldInYear: number | null;
}

/** The database's unique key, so two rows with the same key are the same result. */
export const rowKey = (row: Pick<PastRow, 'office' | 'year' | 'geography' | 'placeId' | 'stage' | 'special' | 'candidateName'>) =>
  [row.office, row.year, row.geography, row.placeId, row.stage, row.special, row.candidateName].join('|');

const MAJOR: Record<string, PartyLetter> = {
  DEMOCRAT: 'D', DEMOCRATIC: 'D', 'DEMOCRATIC-FARMER-LABOR': 'D', 'DEMOCRATIC-FARM-LABOR': 'D', 'DEMOCRATIC-NONPARTISAN LEAGUE': 'D', 'DEMOCRATIC-NPL': 'D',
  REPUBLICAN: 'R',
};

/** Races where the source left every party blank. FEC, Federal Elections 2020 and 2022. */
const BLANK_PARTIES: Record<string, PartyLetter> = {
  'SENATE|2020|WY|CYNTHIA M. LUMMIS': 'R',
  'SENATE|2020|WY|MERAV BEN DAVID': 'D',
  'SENATE|2022|AK|MURKOWSKI, LISA': 'R',
  'SENATE|2022|AK|TSHIBAKA, KELLY C.': 'R',
  'SENATE|2022|AK|KELLEY, BUZZ A.': 'R',
  'SENATE|2022|AK|CHESBRO, PATRICIA R.': 'D',
};

/**
 * The party we count a candidate under. The source's own D/R/other column is wrong in a few races: it files Illinois's
 * and Maryland's 2022 Democratic senators as "other" beside the label DEMOCRATIC. So a major-party label wins over the
 * column, and the label itself is always kept.
 */
export function countedParty(filed: PartyLetter, label: string, race: { office: PastRow['office']; year: number; stateCode: string; candidateName: string }): PartyLetter {
  if (filed !== 'O') return filed;
  const blank = BLANK_PARTIES[`${race.office}|${race.year}|${race.stateCode}|${race.candidateName}`];
  if (blank) return blank;
  for (const line of label.split(', ')) {
    // "REPUBLICAN (NOT IDENTIFIED ON BALLOT)": Georgia's 2000 special named no parties on the ballot.
    const party = MAJOR[line.replace(/ \(NOT IDENTIFIED ON BALLOT\)$/, '')];
    if (party) return party;
    // Minnesota's Republican Party used this name from 1975 to 1995.
    if (line === 'INDEPENDENT-REPUBLICAN' && race.stateCode === 'MN') return 'R';
  }
  return 'O';
}

/** MIT's county file starts here. Earlier presidential elections come from its state file. */
export const FIRST_COUNTY_YEAR = 2000;

/** Fewer places than this and the file was cut short. */
const COMPLETE = { president: { states: 51, counties: 3_100 }, senate: { states: 30 }, house: { districts: 435 } };

/** Checks the file against what the command was told it is. Throws a `PastFileError` that says what's wrong. */
export function parsePastFile(text: string, expected: { office: PastOffice; year: number }): PastFile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new PastFileError('The file is not JSON. Nothing was written.');
  }
  return checkPastFile(json, expected);
}

export function checkPastFile(json: unknown, expected: { office: PastOffice; year: number }): PastFile {
  const named = z.object({ office: z.string(), year: z.number() }).safeParse(json);
  if (!named.success) throw new PastFileError('The file does not say which office and year it holds. Nothing was written.');
  if (named.data.office !== expected.office || named.data.year !== expected.year) {
    throw new PastFileError(`The file holds ${named.data.office} ${named.data.year}, not ${expected.office} ${expected.year}. Nothing was written.`);
  }
  const parsed = PastFileSchema.safeParse(json);
  if (!parsed.success) {
    const problems = parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || 'file'}: ${issue.message}`);
    throw new PastFileError(`The file is malformed (${problems.join('; ')}). Nothing was written.`);
  }
  const file = parsed.data;
  const short = (what: string, got: number, need: number) => {
    if (got < need) throw new PastFileError(`The file has ${got} ${what}; a complete one has at least ${need}. Nothing was written.`);
  };
  if (file.office === 'president') {
    short('states', Object.keys(file.states).length, COMPLETE.president.states);
    if (file.counties || file.year >= FIRST_COUNTY_YEAR) short('counties', Object.keys(file.counties ?? {}).length, COMPLETE.president.counties);
  } else if (file.office === 'senate') short('states', Object.keys(file.states).length, COMPLETE.senate.states);
  else short('districts', Object.keys(file.districts).length, COMPLETE.house.districts);
  return file;
}

const base = { stage: 'GENERAL', special: false, isWriteIn: false, isUnopposed: false, isUnofficial: false, isFirstRound: false, heldInYear: null } as const;

function presidentRows(file: Extract<PastFile, { office: 'president' }>): PastRow[] {
  const { year, candidates } = file;
  const rows: PastRow[] = [];
  const add = (geography: PastRow['geography'], placeId: string, stateCode: string, candidateName: string, party: PartyLetter, partyDetail: string, votes: number) =>
    rows.push({ ...base, office: 'PRESIDENT', year, geography, placeId, stateCode, candidateName, party, partyDetail, votes });
  for (const [state, { votes: [d, r, o], others }] of Object.entries(file.states)) {
    if (others.reduce((sum, [, , n]) => sum + n, 0) !== o) throw new PastFileError(`${state}: the other candidates do not add up to ${o}. Nothing was written.`);
    add('STATE', state, state, candidates.D, 'D', 'DEMOCRAT', d);
    add('STATE', state, state, candidates.R, 'R', 'REPUBLICAN', r);
    for (const [name, label, n] of others) add('STATE', state, state, name, 'O', label, n);
  }
  for (const [fips, [d, r, o]] of Object.entries(file.counties ?? {})) {
    const state = STATE_FIPS_TO_POSTAL[fips.slice(0, 2)];
    if (!state) throw new PastFileError(`County ${fips} is in no state. Nothing was written.`);
    add('COUNTY', fips, state, candidates.D, 'D', 'DEMOCRAT', d);
    add('COUNTY', fips, state, candidates.R, 'R', 'REPUBLICAN', r);
    add('COUNTY', fips, state, ALL_OTHERS, 'O', '', o);
  }
  return rows;
}

function raceRows(file: Extract<PastFile, { office: 'senate' | 'house' }>): PastRow[] {
  const office = file.office === 'senate' ? 'SENATE' as const : 'HOUSE' as const;
  const areas = file.office === 'senate' ? file.states : file.districts;
  return Object.entries(areas).flatMap(([placeId, races]) => races.flatMap((race) => race.candidates.map((candidate): PastRow => {
    const stateCode = placeId.slice(0, 2);
    if (!STATES.has(stateCode)) throw new PastFileError(`${placeId} is in no state. Nothing was written.`);
    if (candidate.votes === null && race.status !== 'unopposed') throw new PastFileError(`${placeId}: ${candidate.name} has no votes, and the race is not marked unopposed. Nothing was written.`);
    return {
      office,
      year: file.year,
      geography: office === 'SENATE' ? 'STATE' : 'DISTRICT',
      placeId,
      stateCode,
      stage: race.stage === 'RUNOFF' ? 'RUNOFF' : 'GENERAL',
      special: race.special,
      candidateName: candidate.name,
      party: countedParty(candidate.party, candidate.partyDetailed, { office, year: file.year, stateCode, candidateName: candidate.name }),
      partyDetail: candidate.partyDetailed,
      votes: candidate.votes,
      isWriteIn: candidate.writein ?? false,
      isUnopposed: race.status === 'unopposed',
      isUnofficial: race.unofficial ?? false,
      isFirstRound: race.firstRound ?? false,
      heldInYear: race.heldIn ?? null,
    };
  })));
}

export function rowsOf(file: PastFile): PastRow[] {
  const rows = file.office === 'president' ? presidentRows(file) : raceRows(file);
  const seen = new Set<string>();
  for (const row of rows) {
    const key = rowKey(row);
    if (seen.has(key)) throw new PastFileError(`${row.placeId} lists ${row.candidateName} twice in one race. Nothing was written.`);
    seen.add(key);
  }
  return rows;
}

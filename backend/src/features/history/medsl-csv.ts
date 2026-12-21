/**
 * Reads one office and year straight from MIT Election Lab's own CSV, as an alternative to the JSON files in the repo.
 * The rules are the ones in CODE/scripts/build-past-results.mjs, which explains each of them; change both together.
 *
 *   President  countypres_2000-2024.csv     Senate  1976-2024-senate-state.csv     House  1976-2024-house.tab
 */
import { FIRST_COUNTY_YEAR, PastFileError, type PartyLetter, type PastOffice, type PastRace } from './past-file.js';

type Row = Record<string, string>;

const HEADERS: Record<PastOffice, string[]> = {
  president: ['year', 'state_po', 'county_fips', 'county_name', 'candidate', 'party', 'candidatevotes', 'version', 'mode'],
  senate: ['year', 'state_po', 'stage', 'special', 'candidate', 'party_detailed', 'writein', 'candidatevotes', 'totalvotes', 'unofficial', 'version', 'party_simplified'],
  house: ['year', 'state_po', 'district', 'stage', 'runoff', 'special', 'candidate', 'party', 'writein', 'candidatevotes', 'totalvotes', 'unofficial', 'version'],
};

/** Ballot accounting lines, and Nevada's "none of these candidates", which elects no one. */
const NOT_CANDIDATES = new Set(['TOTAL VOTES CAST', 'OVERVOTES', 'UNDERVOTES', 'OVER VOTES', 'UNDER VOTES', 'SPOILED', 'BLANK', 'BLANK VOTES', 'VOID', 'VOID VOTES', 'INVALID', 'NONE OF THESE CANDIDATES']);
const D_LABELS = new Set(['DEMOCRAT', 'DEMOCRATIC', 'DEMOCRATIC-FARMER-LABOR', 'DEMOCRATIC-FARM-LABOR', 'DEMOCRATIC-NONPARTISAN LEAGUE', 'DEMOCRATIC-NPL']);
const simplify = (label: string): PartyLetter => (D_LABELS.has(label) ? 'D' : label === 'REPUBLICAN' ? 'R' : 'O');
const NOT_STATES = new Set(['DC', 'PR', 'GU', 'VI', 'AS', 'MP']);

const isTrue = (value: string) => /^true$/i.test(value);
function count(value: string): number | null {
  if (value === '' || value === 'NA' || value === 'nan') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** MIT's versions are YYYYMMDD, but some Senate rows have "11/20/25". */
function versionOf(value: string) {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(value);
  return us ? `20${us[3]}${us[1].padStart(2, '0')}${us[2].padStart(2, '0')}` : value;
}

/** Georgia's January 2021 runoffs filled 2020 seats, so an odd year belongs to the election before it. */
const cycleOf = (year: string) => Number(year) - (Number(year) % 2);

/** RFC 4180, except that a quote only opens a field at its start: MIT has bare \" inside some unquoted names. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; } else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; } else if (ch !== '\r') field += ch;
  }
  if (field !== '' || row.length) rows.push([...row, field]);
  return rows.filter((cells) => cells.length > 1);
}

function readRows(text: string, office: PastOffice): Row[] {
  const [header = [], ...body] = parseCsv(text.replace(/^\uFEFF/, ''));
  const missing = HEADERS[office].filter((column) => !header.includes(column));
  if (missing.length) throw new PastFileError(`This is not MIT's ${office} file: it has no ${missing.join(', ')} column. Nothing was written.`);
  return body.map((cells) => Object.fromEntries(header.map((column, i) => [column, (cells[i] ?? '').replace(/\\"/g, '"').trim()])));
}

/** The same object the JSON files hold, and MIT's version of the rows used. It still has to pass `checkPastFile`. */
export function pastFileFromCsv(text: string, office: PastOffice, year: number): { file: unknown; version: string } {
  if (office === 'president' && year < FIRST_COUNTY_YEAR) {
    throw new PastFileError(`We can't read President ${year} from a CSV. Load the repo's president-${year}.json, which CODE/scripts/build-past-results.mjs makes from MIT's state file. Nothing was written.`);
  }
  const rows = readRows(text, office).filter((row) => (office === 'president' ? Number(row.year) : cycleOf(row.year)) === year);
  if (rows.length === 0) throw new PastFileError(`The CSV has no ${office} rows for ${year}. Nothing was written.`);
  const version = rows.map((row) => versionOf(row.version)).sort().at(-1)!;
  return { file: office === 'president' ? presidentFile(rows, year) : racesFile(rows, office, year), version };
}

/** Florida 2000: the certified canvass replaces the sum of the county returns, which is 2,450 votes short of it. */
const CERTIFIED_STATES: Record<string, { d: number; r: number; others: Array<[string, string, number]> }> = {
  '2000|FL': {
    d: 2912253,
    r: 2912790,
    others: [
      ['RALPH NADER', 'GREEN', 97488], ['PAT BUCHANAN', 'REFORM', 17484], ['HARRY BROWNE', 'LIBERTARIAN', 16415],
      ['JOHN HAGELIN', 'NATURAL LAW', 2281], ['MONICA MOOREHEAD', 'WORKERS WORLD', 1804], ['HOWARD PHILLIPS', 'CONSTITUTION', 1371],
      ['DAVID MCREYNOLDS', 'SOCIALIST', 622], ['JAMES HARRIS', 'SOCIALIST WORKERS', 562], ['WRITE-INS', 'OTHER', 40],
    ],
  },
};

/** A county's FIPS code, or null when the votes belong to the state only. */
function countyCode(row: Row): string | null {
  const raw = row.county_fips;
  // Alaska's codes are state house districts, not boroughs.
  if (!raw || raw === 'NA' || row.state_po === 'AK') return null;
  // Kansas City reports apart from Jackson County, which it is mostly in.
  if (row.state_po === 'MO' && /KANSAS CITY/.test(row.county_name)) return '29095';
  const fips = raw.padStart(5, '0');
  // Oglala Lakota County, SD was Shannon County until 2015.
  return fips === '46113' ? '46102' : fips;
}

function presidentFile(rows: Row[], year: number) {
  const candidates: Partial<Record<'D' | 'R', string>> = {};
  const partyOf = new Map<string, string>();
  // state → county (or '' for none) → candidate and reporting area → votes by method
  const areas = new Map<string, Map<string, { candidate: string; modes: Record<string, number> }>>();
  for (const row of rows) {
    if (NOT_CANDIDATES.has(row.candidate) || (NOT_STATES.has(row.state_po) && row.state_po !== 'DC')) continue;
    const n = count(row.candidatevotes);
    if (n === null) continue;
    const party = row.party || 'OTHER';
    partyOf.set(row.candidate, party);
    if (party === 'DEMOCRAT') candidates.D = row.candidate;
    if (party === 'REPUBLICAN') candidates.R = row.candidate;
    const fips = countyCode(row);
    const area = `${row.state_po}|${fips ?? ''}`;
    if (!areas.has(area)) areas.set(area, new Map());
    const key = `${row.candidate}|${row.county_fips}`;
    const entry = areas.get(area)!.get(key) ?? { candidate: row.candidate, modes: {} };
    // Votes with no county are added up whatever their method.
    const mode = fips ? row.mode.toUpperCase() || 'TOTAL*' : 'TOTAL';
    entry.modes[mode] = (entry.modes[mode] ?? 0) + n;
    areas.get(area)!.set(key, entry);
  }

  const slot = (candidate: string) => (partyOf.get(candidate) === 'DEMOCRAT' ? 0 : partyOf.get(candidate) === 'REPUBLICAN' ? 1 : 2);
  const counties: Record<string, number[]> = {};
  const states: Record<string, { votes: number[]; others: Map<string, number> }> = {};
  for (const [area, entries] of areas) {
    const [state, fips] = area.split('|');
    const county = [0, 0, 0];
    states[state] ??= { votes: [0, 0, 0], others: new Map() };
    for (const { candidate, modes } of entries.values()) {
      // The total when there is one: some states list part of the methods beside it.
      const n = modes.TOTAL ?? modes['TOTAL*'] ?? Object.values(modes).reduce((sum, value) => sum + value, 0);
      county[slot(candidate)] += n;
      if (slot(candidate) === 2) states[state].others.set(candidate, (states[state].others.get(candidate) ?? 0) + n);
    }
    if (fips && county[0] + county[1] + county[2] > 0) counties[fips] = county;
    county.forEach((n, i) => { states[state].votes[i] += n; });
  }
  return {
    office: 'president',
    year,
    candidates,
    states: Object.fromEntries(Object.entries(states).sort(([a], [b]) => a.localeCompare(b)).map(([state, { votes, others }]) => {
      const certified = CERTIFIED_STATES[`${year}|${state}`];
      if (certified) return [state, { votes: [certified.d, certified.r, certified.others.reduce((sum, [, , n]) => sum + n, 0)], others: certified.others }];
      return [state, { votes, others: [...others].sort((a, b) => b[1] - a[1]).map(([name, n]) => [name, partyOf.get(name) ?? 'OTHER', n]) }];
    })),
    counties,
  };
}

/** One entry per candidate. A fusion candidate's party lines are added together under their biggest major party. */
function raceCandidates(rows: Row[], office: 'senate' | 'house') {
  const byName = new Map<string, { name: string; votes: number; writein: boolean; lines: Array<{ label: string; party: PartyLetter; votes: number }> }>();
  for (const row of rows) {
    const writein = isTrue(row.writein);
    const name = row.candidate || (writein ? 'WRITE-IN' : 'UNNAMED');
    const raw = office === 'senate' ? row.party_detailed : row.party;
    const label = raw && raw !== 'NA' ? raw : writein ? 'WRITE-IN' : '';
    const party = office === 'house' ? simplify(label) : row.party_simplified === 'DEMOCRAT' ? 'D' : row.party_simplified === 'REPUBLICAN' ? 'R' : 'O';
    const votes = count(row.candidatevotes) ?? 0;
    const entry = byName.get(name) ?? { name, votes: 0, writein, lines: [] };
    entry.votes += votes;
    entry.lines.push({ label, party, votes });
    byName.set(name, entry);
  }
  return [...byName.values()].map(({ name, votes, writein, lines }) => ({
    name,
    party: lines.filter((line) => line.party !== 'O').sort((a, b) => b.votes - a.votes)[0]?.party ?? ('O' as const),
    partyDetailed: [...new Set(lines.map((line) => line.label).filter(Boolean))].join(', '),
    votes: votes as number | null,
    ...(writein ? { writein: true as const } : {}),
  })).sort((a, b) => b.votes! - a.votes! || a.name.localeCompare(b.name));
}

function racesFile(rows: Row[], office: 'senate' | 'house', year: number) {
  const raceOf = (row: Row) => `${row.year}|${row.state_po}|${row.special}`;
  // Georgia 1992 and 2008: the November round is labelled "pre", and the runoff "gen".
  const relabelled = new Set(rows.filter((row) => row.stage.toLowerCase() === 'pre').map(raceOf));
  const areas = new Map<string, Map<string, { special: boolean; stage: 'GEN' | 'RUNOFF'; heldIn: number; rows: Row[] }>>();
  for (const row of rows) {
    if (NOT_STATES.has(row.state_po) || NOT_CANDIDATES.has(row.candidate.toUpperCase())) continue;
    const stage = row.stage.toUpperCase();
    const special = isTrue(row.special);
    // Texas's court-ordered 1996 House elections were open November specials, filed as primaries.
    if (stage === 'PRI' && !(office === 'house' && special)) continue;
    const runoff = stage.includes('RUNOFF') || (office === 'house' && isTrue(row.runoff)) || (relabelled.has(raceOf(row)) && stage === 'GEN');
    const area = office === 'senate' ? row.state_po : `${row.state_po}-${row.district.padStart(2, '0')}`;
    const races = areas.get(area) ?? new Map();
    areas.set(area, races);
    const key = `${special}|${runoff}`;
    if (!races.has(key)) races.set(key, { special, stage: runoff ? 'RUNOFF' : 'GEN', heldIn: Number(row.year), rows: [] });
    races.get(key)!.rows.push(row);
  }
  const built = Object.fromEntries([...areas].sort(([a], [b]) => a.localeCompare(b)).map(([area, races]) => [area, [...races.values()]
    .sort((a, b) => Number(a.special) - Number(b.special) || a.stage.localeCompare(b.stage))
    .map((race): PastRace => {
      const candidates = raceCandidates(race.rows, office);
      // Florida and a few others print no count for someone unopposed; MIT files 1 or -1.
      const unopposed = Math.max(...race.rows.map((row) => count(row.totalvotes) ?? 0)) <= 1 && candidates.filter((candidate) => !candidate.writein).length <= 1;
      const state = area.slice(0, 2);
      return {
        special: race.special,
        stage: race.stage,
        ...(race.heldIn !== year ? { heldIn: race.heldIn } : {}),
        ...(race.rows.some((row) => isTrue(row.unofficial)) ? { unofficial: true as const } : {}),
        ...((state === 'ME' && year >= 2018) || (state === 'AK' && year >= 2022) ? { firstRound: true as const } : {}),
        ...(unopposed ? { status: 'unopposed' as const } : {}),
        candidates: unopposed ? candidates.map((candidate) => ({ ...candidate, votes: null })) : candidates,
      };
    })]));
  return { office, year, [office === 'senate' ? 'states' : 'districts']: built };
}

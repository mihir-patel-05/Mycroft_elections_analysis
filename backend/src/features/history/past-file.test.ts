import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pastFileFromCsv } from './medsl-csv.js';
import { ALL_OTHERS, checkPastFile, parsePastFile, PastFileError, rowsOf, type PastFile, type PastOffice } from './past-file.js';

const FOLDER = new URL('../../../../CODE/public/data/past-results/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, FOLDER), 'utf8');
const load = (office: PastOffice, year: number) => parsePastFile(read(`${office}-${year}.json`), { office, year });

test('a president file becomes a row for each candidate, by state and by county', () => {
  const rows = rowsOf(load('president', 2024));
  const philadelphia = rows.filter((row) => row.placeId === '42101');
  assert.deepEqual(philadelphia.map((row) => [row.geography, row.stateCode, row.party, row.candidateName]), [
    ['COUNTY', 'PA', 'D', 'KAMALA D HARRIS'], ['COUNTY', 'PA', 'R', 'DONALD J TRUMP'], ['COUNTY', 'PA', 'O', ALL_OTHERS],
  ]);
  const states = rows.filter((row) => row.geography === 'STATE');
  assert.equal(new Set(states.map((row) => row.placeId)).size, 51);
  assert.equal(states.reduce((sum, row) => sum + row.votes!, 0), 155_183_617);
  assert.equal(rows.some((row) => row.geography === 'COUNTY' && row.stateCode === 'AK'), false, 'Alaska has no county results');
});

test('a presidential election before 2000 has states and no counties, not counties with zero votes', () => {
  // National totals as the files add them up. How they differ from the official count: docs/plans/past-results-import.md.
  const national = Object.fromEntries([1976, 1980, 1984, 1988, 1992, 1996].map((year) => {
    const rows = rowsOf(load('president', year));
    assert.ok(rows.every((row) => row.geography === 'STATE'), `${year} has states only`);
    assert.equal(new Set(rows.map((row) => row.placeId)).size, 51);
    return [year, (['D', 'R'] as const).map((party) => rows.filter((row) => row.party === party).reduce((sum, row) => sum + row.votes!, 0))];
  }));
  assert.deepEqual(national, {
    1976: [40_825_839, 39_145_771], 1980: [35_480_948, 43_898_770], 1984: [37_568_137, 54_455_073],
    1988: [41_809_074, 48_886_097], 1992: [44_908_303, 39_103_872], 1996: [47_401_898, 39_198_482],
  });
  // The FEC's count, not MIT's.
  const carolina = rowsOf(load('president', 1992)).filter((row) => row.placeId === 'SC');
  assert.deepEqual(carolina.slice(0, 3).map((row) => [row.candidateName, row.votes]), [['BILL CLINTON', 479_514], ['GEORGE H.W. BUSH', 577_507], ['ROSS PEROT', 138_872]]);
  assert.equal(carolina.reduce((sum, row) => sum + row.votes!, 0), 1_202_527);
  // New York adds each nominee's Liberal and Conservative lines to the major-party one, and counts no blank ballots.
  const york = rowsOf(load('president', 1996)).filter((row) => row.placeId === 'NY');
  assert.equal(york.filter((row) => row.candidateName === 'BILL CLINTON').length, 1);
  assert.ok(!york.some((row) => /BLANK/.test(row.candidateName)));
});

test('only an election before 2000 may come without counties', () => {
  const { counties: _gone, ...file } = JSON.parse(read('president-2000.json'));
  assert.throws(() => checkPastFile(file, { office: 'president', year: 2000 }), /0 counties; a complete one has at least 3100/);
  const early = JSON.parse(read('president-1996.json'));
  assert.throws(() => checkPastFile({ ...early, counties: {} }, { office: 'president', year: 1996 }), /0 counties/);
  assert.throws(() => pastFileFromCsv('year\n1996', 'president', 1996), /can't read President 1996 from a CSV/);
});

test('an unopposed candidate has no votes, not zero votes', () => {
  const row = rowsOf(load('house', 2024)).find((item) => item.placeId === 'FL-20')!;
  assert.equal(row.isUnopposed, true);
  assert.equal(row.votes, null);
});

test('runoffs, specials and the year they were held are kept apart', () => {
  const georgia = rowsOf(load('senate', 2020)).filter((row) => row.placeId === 'GA');
  assert.deepEqual([...new Set(georgia.map((row) => `${row.special ? 'special' : 'regular'} ${row.stage} ${row.heldInYear}`))].sort(), [
    'regular GENERAL null', 'regular RUNOFF 2021', 'special GENERAL null', 'special RUNOFF 2021',
  ]);
});

test('a major-party label wins over the source calling the candidate "other"', () => {
  const party = (file: PastFile, place: string, name: string) => rowsOf(file).find((row) => row.placeId === place && row.candidateName === name)!;
  const senate = load('senate', 2022);
  assert.equal(party(senate, 'IL', 'TAMMY DUCKWORTH').party, 'D');
  assert.equal(party(senate, 'IL', 'TAMMY DUCKWORTH').partyDetail, 'DEMOCRATIC');
  assert.equal(party(senate, 'AK', 'MURKOWSKI, LISA').party, 'R');
  assert.equal(party(load('house', 1992), 'MN-03', 'JIM RAMSTAD').party, 'R');
  // Independents stay independent, whoever they caucus with.
  assert.equal(party(load('senate', 2024), 'ME', 'ANGUS S. KING JR.').party, 'O');
});

test('a file for another office or year, or a broken one, is refused with the reason', () => {
  const text = read('house-2024.json');
  const refused = (body: string, office: PastOffice, year: number, reason: RegExp) =>
    assert.throws(() => parsePastFile(body, { office, year }), (error) => error instanceof PastFileError && reason.test(error.message));
  refused(text, 'house', 2022, /holds house 2024, not house 2022/);
  refused(text, 'senate', 2024, /holds house 2024, not senate 2024/);
  refused('<!doctype html>', 'house', 2024, /not JSON/);
  refused(text.slice(0, 5000), 'house', 2024, /not JSON/);

  const file = JSON.parse(text);
  const { 'PA-07': _gone, ...rest } = file.districts;
  refused(JSON.stringify({ ...file, districts: rest }), 'house', 2024, /434 districts/);
  const edited = structuredClone(file);
  edited.districts['PA-07'][0].candidates[0].votes = '12';
  refused(JSON.stringify(edited), 'house', 2024, /malformed \(districts\.PA-07/);
  edited.districts['PA-07'][0].candidates[0].votes = null;
  assert.throws(() => rowsOf(checkPastFile(edited, { office: 'house', year: 2024 })), /no votes, and the race is not marked unopposed/);
});

/** Writes a file back out the way MIT lays it out, so reading the CSV must give the same rows. */
function toCsv(file: PastFile): string {
  const quote = (value: string | number) => (/,/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value).replace(/"/g, '\\"'));
  const lines: Array<Array<string | number>> = [];
  if (file.office === 'president') {
    lines.push(['year', 'state_po', 'county_name', 'county_fips', 'candidate', 'party', 'candidatevotes', 'version', 'mode']);
    const add = (state: string, fips: string, name: string, party: string, votes: number) => lines.push([file.year, state, 'X', fips, name, party, votes, '20260225', 'TOTAL']);
    const inCounties = new Map<string, number[]>();
    const stateOf = new Map(rowsOf(file).map((row) => [row.placeId, row.stateCode]));
    for (const [fips, [d, r]] of Object.entries(file.counties ?? {})) {
      const state = stateOf.get(fips)!;
      add(state, String(Number(fips)), file.candidates.D, 'DEMOCRAT', d);
      add(state, String(Number(fips)), file.candidates.R, 'REPUBLICAN', r);
      const sum = inCounties.get(state) ?? [0, 0];
      inCounties.set(state, [sum[0] + d, sum[1] + r]);
    }
    // What a state has beyond its counties comes with no county code, as MIT files overseas votes.
    for (const [state, { votes: [d, r], others }] of Object.entries(file.states)) {
      const [cd, cr] = inCounties.get(state) ?? [0, 0];
      add(state, 'NA', file.candidates.D, 'DEMOCRAT', d - cd);
      add(state, 'NA', file.candidates.R, 'REPUBLICAN', r - cr);
      for (const [name, label, n] of others) add(state, 'NA', name, label, n);
    }
  } else {
    const house = file.office === 'house';
    lines.push(['year', 'state_po', 'district', 'stage', 'runoff', 'special', 'candidate', house ? 'party' : 'party_detailed', 'party_simplified', 'writein', 'candidatevotes', 'totalvotes', 'unofficial', 'version']);
    for (const [area, races] of Object.entries(file.office === 'house' ? file.districts : file.states)) for (const race of races) for (const candidate of race.candidates) {
      lines.push([
        race.heldIn ?? file.year, area.slice(0, 2), Number(area.slice(3) || 0), race.stage === 'RUNOFF' ? 'GEN RUNOFF' : 'GEN', race.stage === 'RUNOFF' ? 'TRUE' : 'FALSE', race.special ? 'TRUE' : 'FALSE',
        candidate.name, candidate.partyDetailed, { D: 'DEMOCRAT', R: 'REPUBLICAN', O: 'OTHER' }[candidate.party], candidate.writein ? 'TRUE' : 'FALSE',
        candidate.votes ?? 1, race.status ? 1 : 1000, race.unofficial ? 'TRUE' : 'FALSE', '20250910',
      ]);
    }
  }
  return lines.map((line) => line.map(quote).join(',')).join('\r\n');
}

test("MIT's own CSV gives the same rows as the JSON made from it", () => {
  for (const [office, year] of [['senate', 2020], ['senate', 2024], ['house', 2024]] as const) {
    const file = load(office, year);
    const { file: fromCsv, version } = pastFileFromCsv(toCsv(file), office, year);
    const sorted = (item: PastFile) => rowsOf(item).map((row) => ({ ...row, party: row.party })).sort((a, b) => `${a.placeId}${a.special}${a.stage}${a.candidateName}`.localeCompare(`${b.placeId}${b.special}${b.stage}${b.candidateName}`));
    assert.deepEqual(sorted(checkPastFile(fromCsv, { office, year })), sorted(file), `${office} ${year}`);
    assert.equal(version, '20250910');
  }
  const file = load('president', 2024);
  const fromCsv = checkPastFile(pastFileFromCsv(toCsv(file), 'president', 2024).file, { office: 'president', year: 2024 });
  const votes = (item: PastFile) => rowsOf(item).filter((row) => row.geography === 'STATE' || row.party !== 'O').map((row) => `${row.placeId} ${row.candidateName} ${row.votes}`).sort();
  assert.deepEqual(votes(fromCsv), votes(file));
});

test("MIT's odd rows are read by the same rules as the repo's script", () => {
  const president = pastFileFromCsv([
    'year,state_po,county_name,county_fips,candidate,party,candidatevotes,version,mode',
    '2024,MO,JACKSON,29095,A DEM,DEMOCRAT,100,20260225,TOTAL',
    '2024,MO,JACKSON,29095,A REP,REPUBLICAN,90,20260225,TOTAL',
    '2024,MO,KANSAS CITY,36000,A DEM,DEMOCRAT,50,20260225,TOTAL', // joins Jackson County
    '2024,AZ,APACHE,4001,A DEM,DEMOCRAT,7,20260225,EARLY', // methods add up when there is no total
    '2024,AZ,APACHE,4001,A DEM,DEMOCRAT,8,20260225,ELECTION DAY',
    '2024,AZ,PIMA,4019,A DEM,DEMOCRAT,20,20260225,TOTAL', // a total wins over the methods beside it
    '2024,AZ,PIMA,4019,A DEM,DEMOCRAT,11,20260225,EARLY',
    '2024,AK,DISTRICT 1,2001,A DEM,DEMOCRAT,5,20260225,TOTAL', // state only
    '2024,SD,OGLALA LAKOTA,46113,A DEM,DEMOCRAT,3,20260225,TOTAL',
    '2024,AZ,PIMA,4019,OVERVOTES,,99,20260225,TOTAL',
    '2020,AZ,PIMA,4019,OLD DEM,DEMOCRAT,1,20260225,TOTAL',
  ].join('\n'), 'president', 2024).file as { counties: unknown; states: Record<string, { votes: number[] }>; candidates: unknown };
  assert.deepEqual(president.counties, { '29095': [150, 90, 0], '04001': [15, 0, 0], '04019': [20, 0, 0], '46102': [3, 0, 0] });
  assert.deepEqual(president.states.AK.votes, [5, 0, 0]);
  assert.deepEqual(president.candidates, { D: 'A DEM', R: 'A REP' });

  const house = pastFileFromCsv([
    'year,state_po,district,stage,runoff,special,candidate,party,writein,candidatevotes,totalvotes,unofficial,version',
    '2022,NY,1,GEN,FALSE,FALSE,"LEE, ANN",WORKING FAMILIES,FALSE,10,300,FALSE,20250910', // fusion lines add up
    '2022,NY,1,GEN,FALSE,FALSE,"LEE, ANN",DEMOCRAT,FALSE,140,300,FALSE,20250910',
    '2022,NY,1,GEN,FALSE,FALSE,JOHN \\"JACK\\" ROE,REPUBLICAN,FALSE,150,300,FALSE,20250910',
    '2022,NY,1,PRI,FALSE,FALSE,PRIMARY LOSER,REPUBLICAN,FALSE,9,9,FALSE,20250910',
    '2022,FL,5,GEN,FALSE,FALSE,ONLY ONE,REPUBLICAN,FALSE,-1,-1,FALSE,20250910',
  ].join('\n'), 'house', 2022).file as { districts: Record<string, Array<Record<string, unknown>>> };
  assert.deepEqual(house.districts['NY-01'][0].candidates, [
    { name: 'JOHN "JACK" ROE', party: 'R', partyDetailed: 'REPUBLICAN', votes: 150 },
    { name: 'LEE, ANN', party: 'D', partyDetailed: 'WORKING FAMILIES, DEMOCRAT', votes: 150 },
  ]);
  assert.equal(house.districts['FL-05'][0].status, 'unopposed');

  assert.throws(() => pastFileFromCsv('a,b\n1,2', 'house', 2022), /not MIT's house file/);
  assert.throws(() => pastFileFromCsv('year,state_po,district,stage,runoff,special,candidate,party,writein,candidatevotes,totalvotes,unofficial,version\n2020,NY,1,GEN,FALSE,FALSE,X,DEMOCRAT,FALSE,1,1,FALSE,1', 'house', 2022), /no house rows for 2022/);
});

test('the files the map reads already hold the corrected parties', () => {
  for (const name of readdirSync(FOLDER)) {
    const match = /^(senate|house)-(\d{4})\.json$/.exec(name);
    if (!match) continue;
    const [office, year] = [match[1] as PastOffice, Number(match[2])];
    const file = load(office, year);
    const places = Object.entries('states' in file ? file.states : 'districts' in file ? file.districts : {}) as Array<[string, Array<{ special: boolean; stage: string; candidates: Array<{ name: string; party: string }> }>]>;
    const filed = places.flatMap(([place, races]) => races.flatMap((race) => race.candidates.map((candidate) => `${place} ${candidate.name} ${candidate.party}`)));
    assert.deepEqual(filed, rowsOf(file).map((row) => `${row.placeId} ${row.candidateName} ${row.party}`), name);
  }
});

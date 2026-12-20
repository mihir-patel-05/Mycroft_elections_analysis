/**
 * The 2026 results in the shape past results have. They come through the results read model, so the same rules decide
 * what is withheld, what is certified and whether test data shows.
 */
import type { ElectionResultsResponse } from '../election-results/contracts.js';
import type { RaceCandidate, RaceResult } from './compare.js';
import { PARTY_WORDS, properCase } from './labels.js';
import { STATE_NAMES } from './places.js';

export const CURRENT_YEAR = 2026;
/** Florida and Ohio fill the rest of a term in 2026 (CODE/src/features/simulator/midterms/races2026.ts). */
const SENATE_SPECIALS = new Set(['FL', 'OH']);
/** A race whose counties hold less than this share of its votes is missing some of them. */
const COUNTIES_COMPLETE = 0.995;

export interface Office2026 {
  /** Each race as a whole. A race decided in a runoff is here twice, once for each round. */
  races: RaceResult[];
  contests: number;
  /** Each race's votes in each county it reports. A county split between districts appears once for each. */
  counties: RaceResult[];
  withCounties: number;
  /** Races that list counties, but not all of them. */
  missingCounties: string[];
  /** Races that go to a runoff we don't have yet, so their numbers are the first round's. */
  toRunoff: string[];
  /** Races decided in a runoff. Only the race as a whole has the runoff's votes; its counties have the first round's. */
  inRunoff: string[];
}
export interface Results2026 {
  senate: Office2026;
  house: Office2026;
  source: { name: string; url: string | null; asOf: string | null; note?: string };
  isMockData: boolean;
}

type Contest = NonNullable<ElectionResultsResponse['data']>;
const empty = (): Office2026 => ({ races: [], contests: 0, counties: [], withCounties: 0, missingCounties: [], toRunoff: [], inRunoff: [] });

function candidatesOf(contest: Pick<Contest, 'candidates'>, results: Array<{ candidacyId: string; votes: number }>, counted: boolean): RaceCandidate[] {
  const votes = new Map(results.map((result) => [result.candidacyId, result.votes]));
  return contest.candidates.map((candidate): RaceCandidate => {
    const short = candidate.party?.abbreviation;
    const party = short === 'D' || short === 'R' ? short : 'O';
    return {
      name: properCase(candidate.displayName),
      party,
      partyLabel: party === 'O' ? candidate.party?.name ?? 'Other or not recorded' : PARTY_WORDS[party],
      votes: counted ? votes.get(candidate.candidacyId) ?? null : null,
      writeIn: candidate.isWriteIn ?? false,
    };
  }).sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0) || a.name.localeCompare(b.name));
}

/** Null when no source of 2026 results is switched on, or none of its races can be shown. */
export function results2026(responses: ElectionResultsResponse[]): Results2026 | null {
  const result = { senate: empty(), house: empty() };
  let source: Results2026['source'] | null = null;
  let isMockData = false;
  for (const { data, meta } of responses) {
    const state = data?.contest.jurisdiction.stateCode;
    if (!data || !state || !STATE_NAMES[state] || data.election.cycle !== CURRENT_YEAR) continue;
    const senate = data.contest.officeType === 'US_SENATE';
    if (!senate && (data.contest.officeType !== 'US_HOUSE' || !data.contest.districtCode)) continue;
    const office = senate ? result.senate : result.house;
    const code = senate ? `${state}-SEN` : `${state}-${data.contest.districtCode!.padStart(2, '0')}`;
    if (meta.isMockData || data.isTestData) isMockData = true;
    if (!source || meta.updatedAt > source.asOf!) source = { name: meta.source.name, url: meta.source.url, asOf: meta.updatedAt };

    // 0 votes in a whole race is a count that hasn't come, not a result.
    const counted = data.totalVotes > 0;
    const { calls = [], finalStatus } = data;
    const runoff = finalStatus?.runoff;
    // The first round can be certified before the runoff is held, so the status alone doesn't say.
    const awaitingRunoff = !runoff && (finalStatus?.status === 'RUNOFF'
      || (calls.some((call) => call.kind === 'ADVANCED') && !calls.some((call) => call.kind === 'WINNER')));
    const race = {
      state,
      code,
      special: senate && SENATE_SPECIALS.has(state),
      stage: 'general' as 'general' | 'runoff',
      provisional: data.certificationState !== 'CERTIFIED',
      notes: [
        ...(awaitingRunoff ? ['Goes to a runoff. These are the first round\'s votes'] : []),
        ...(runoff ? ['The first round. A runoff decided the seat'] : []),
        ...(state === 'ME' || state === 'AK' ? ['First-choice votes, before the ranked-choice count'] : []),
      ],
    };
    office.contests++;
    if (awaitingRunoff) office.toRunoff.push(code);
    if (runoff) {
      office.inRunoff.push(code);
      const finalists = new Set(runoff.results.map((result) => result.candidacyId));
      office.races.push({
        ...race,
        placeId: senate ? state : code,
        stage: 'runoff',
        candidates: candidatesOf({ candidates: data.candidates.filter((candidate) => finalists.has(candidate.candidacyId)) }, runoff.results, true),
        total: runoff.results.reduce((sum, result) => sum + result.votes, 0),
        notes: [],
      });
    }
    office.races.push({ ...race, placeId: senate ? state : code, candidates: candidatesOf(data, data.candidateResults, counted), total: counted ? data.totalVotes : null });

    const units = data.reportingUnitResults.filter((unit) => unit.reportingUnit.type === 'COUNTY' && unit.reportingUnit.countyFips);
    if (units.length) office.withCounties++;
    if (counted && units.length && units.reduce((sum, unit) => sum + unit.totalVotes, 0) < data.totalVotes * COUNTIES_COMPLETE) office.missingCounties.push(code);
    for (const unit of units) {
      office.counties.push({
        ...race,
        placeId: unit.reportingUnit.countyFips!,
        // A race can be certified on the state's own totals while its counties are still the feed's count.
        provisional: unit.certificationState !== 'CERTIFIED',
        candidates: candidatesOf(data, unit.candidateResults, counted),
        total: counted ? unit.totalVotes : null,
      });
    }
  }
  return source ? { ...result, source, isMockData } : null;
}

/**
 * One county's races. Districts cross county lines by slivers where nobody votes (Jefferson County, CO has 0 votes in
 * CO-01), so a part with 0 votes is left out when another part of the county has some.
 */
export function countyRaces(races: RaceResult[]): RaceResult[] {
  const withVotes = races.filter((race) => race.total !== 0);
  return withVotes.length ? withVotes : races.map((race) => ({ ...race, total: null }));
}

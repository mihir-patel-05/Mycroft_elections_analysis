/** Reads `historical_results` back as races, the shape the comparison works on. */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { RaceResult } from './compare.js';
import { candidateName, partyLabel } from './labels.js';
import type { PastOffice } from './past-file.js';
import type { Geography } from './places.js';

export type Db = Pick<PrismaClient, 'historicalResult' | 'areaDemographics' | 'dataSource' | '$queryRaw'>;

const OFFICES = { president: 'PRESIDENT', senate: 'SENATE', house: 'HOUSE' } as const;
const GEOGRAPHIES = { state: 'STATE', district: 'DISTRICT', county: 'COUNTY' } as const;

/**
 * Louisiana races that went to a runoff, where MIT files one set of numbers made from both rounds. The 2002 Senate totals
 * are the two rounds added together, and the 2014 ones are the runoff's plus exactly a million each. No margin made from
 * them means anything, so we show none.
 */
const MIXED_ROUNDS = new Set(['SENATE|2002|LA', 'SENATE|2014|LA', 'SENATE|2016|LA', 'HOUSE|2006|LA-02', 'HOUSE|2014|LA-05', 'HOUSE|2014|LA-06', 'HOUSE|2016|LA-03', 'HOUSE|2016|LA-04', 'HOUSE|2020|LA-05']);
const MIXED_NOTE = 'This race went to a runoff, and our source mixes the votes from both rounds, so we show no result.';

/** Presidential state totals that are the official count and not our source's own number, as in build-past-results.mjs. */
const CERTIFIED_NOTES: Record<string, string> = {
  '2000|FL': 'The certified statewide count. Florida\'s counties add up to 2,450 fewer votes.',
  '1992|SC': 'The FEC\'s official count. Our source has 46,000 more votes for Clinton and 19,615 fewer for Perot.',
};

const SELECT = {
  office: true, year: true, geography: true, placeId: true, stateCode: true, stage: true, special: true, candidateName: true, party: true,
  partyDetail: true, votes: true, isWriteIn: true, isUnopposed: true, isUnofficial: true, isFirstRound: true, heldInYear: true,
} satisfies Prisma.HistoricalResultSelect;
type Row = Prisma.HistoricalResultGetPayload<{ select: typeof SELECT }>;

function toRaces(rows: Row[]): RaceResult[] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = `${row.placeId}|${row.special}|${row.stage}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()].map((group) => {
    const [first] = group;
    const unusable = MIXED_ROUNDS.has(`${first.office}|${first.year}|${first.placeId}`) ? MIXED_NOTE : undefined;
    const counted = group.every((row) => row.votes !== null);
    return {
      placeId: first.placeId,
      state: first.stateCode,
      code: first.office === 'PRESIDENT' ? null : first.office === 'SENATE' ? `${first.placeId}-SEN` : first.placeId,
      special: first.special,
      stage: first.stage === 'RUNOFF' ? 'runoff' as const : 'general' as const,
      candidates: group.map((row) => ({
        name: candidateName(row.candidateName),
        party: row.party,
        partyLabel: partyLabel(row.party, row.partyDetail, row.isWriteIn),
        votes: unusable ? null : row.votes,
        writeIn: row.isWriteIn,
      })).sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0) || a.name.localeCompare(b.name)),
      total: counted ? group.reduce((sum, row) => sum + row.votes!, 0) : null,
      // Past elections are settled, even where the source collected the votes before they were certified.
      provisional: false,
      ...(unusable ? { unusable } : {}),
      notes: [
        ...(unusable ? [unusable] : []),
        ...(first.heldInYear ? [`Held in ${first.heldInYear}`] : []),
        ...(group.some((row) => row.isFirstRound) ? ['First-choice votes, before the ranked-choice count'] : []),
        ...(group.some((row) => row.isUnofficial) ? ['Our source collected these votes before they were certified'] : []),
        ...(first.office === 'PRESIDENT' && CERTIFIED_NOTES[`${first.year}|${first.placeId}`] ? [CERTIFIED_NOTES[`${first.year}|${first.placeId}`]] : []),
      ],
    };
  });
}

export async function pastRaces(db: Db, office: PastOffice, year: number, geography: Geography, state: string | null): Promise<RaceResult[]> {
  return toRaces(await db.historicalResult.findMany({
    where: { office: OFFICES[office], year, geography: GEOGRAPHIES[geography], ...(state ? { stateCode: state } : {}) },
    select: SELECT,
  }));
}

export interface PastRaceGroup { office: PastOffice; year: number; races: RaceResult[] }

const byElection = (rows: Row[]): PastRaceGroup[] => {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = `${row.office}|${row.year}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((group) => ({ office: group[0].office.toLowerCase() as PastOffice, year: group[0].year, races: toRaces(group) }));
};

/** Everything stored for one place, by election. */
export async function pastRacesAt(db: Db, placeId: string): Promise<PastRaceGroup[]> {
  return byElection(await db.historicalResult.findMany({ where: { placeId }, select: SELECT }));
}

/** Every past House race in a state, by election, for the state's own total. */
export async function pastHouseRacesIn(db: Db, state: string): Promise<PastRaceGroup[]> {
  return byElection(await db.historicalResult.findMany({ where: { office: 'HOUSE', geography: 'DISTRICT', stateCode: state }, select: SELECT }));
}

export interface PastElection {
  office: PastOffice;
  year: number;
  geographies: Geography[];
  source: { name: string; url: string | null; asOf: string | null; note: string };
}

/** Every past election in the table. `asOf` is the date of MIT's version, not of our import. */
export async function pastElections(db: Db): Promise<PastElection[]> {
  const rows = await db.$queryRaw<Array<{ office: string; year: number; geographies: string[]; name: string; url: string | null; attribution: string; as_of: Date | null }>>`
    SELECT lower(g.office::text) AS office, g.year, g.geographies, s.name, s.homepage_url AS url, s.attribution_text AS attribution, g.as_of
    FROM (
      SELECT r.office, r.year, r.source_id, array_agg(DISTINCT lower(r.geography::text)) AS geographies, max(a.source_updated_at) AS as_of
      FROM historical_results r JOIN raw_artifacts a ON a.id = r.raw_artifact_id
      GROUP BY r.office, r.year, r.source_id
    ) g JOIN data_sources s ON s.id = g.source_id`;
  return rows.map((row) => ({
    office: row.office as PastOffice,
    year: row.year,
    geographies: (['state', 'district', 'county'] as const).filter((geography) => row.geographies.includes(geography)),
    source: { name: row.name, url: row.url, asOf: row.as_of?.toISOString() ?? null, note: row.attribution },
  }));
}

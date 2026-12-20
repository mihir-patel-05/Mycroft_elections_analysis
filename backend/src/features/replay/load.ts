/**
 * The database reads behind the replay and the scorecard. One SQL row per stored count, with its votes as arrays:
 * the night has tens of thousands of vote rows, and loading them as Prisma objects is many times slower.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { servableSourceWhere, type ReadModelConfig } from '../election-results/read-model.js';
import { certificationRecord } from '../election-results/certification-record.js';
import { currentEvent, RANKED_CHOICE_STATES } from '../election-results/final-status.js';
import { majorParty } from '../../utils/person-name.js';
import type { PartyCode, ReplayCall } from './contracts.js';
import { POLL_CLOSINGS } from './poll-closings.js';
import type { FeedRead } from './night.js';

export type ReadConfig = Pick<ReadModelConfig, 'enabledProviderKeys' | 'showTestData'>;

/** Epoch seconds as the database keeps times: UTC, with no zone. */
const stamp = (at: number) => Prisma.sql`(to_timestamp(${at}) AT TIME ZONE 'UTC')`;
/** Rounded up, so nothing is shown before it was true. */
const epoch = (date: Date) => Math.ceil(date.getTime() / 1000);

export interface RaceCandidate {
  candidacyId: string;
  id: string;
  name: string;
  party: PartyCode;
  partyLabel: string;
  fecId: string | null;
}

export interface Race {
  contestId: string;
  code: string;
  office: 'senate' | 'house';
  state: string;
  district: string | null;
  kind: 'normal' | 'unopposed' | 'ranked-choice' | 'runoff';
  polls: { first: number; last: number } | null;
  candidates: RaceCandidate[];
  certified: boolean;
  /** The race's total is the state's certified one. Its counties are still the feed's, and may not add up to it. */
  stateTotal: boolean;
  /** Winner calls only, in order. The two who advance to a runoff are not winners. */
  calls: ReplayCall[];
  /** The calls that sent candidates to a runoff. */
  advanced: ReplayCall[];
  /** The round that decided the race, once an admin has entered it: ranked choice's last, or a runoff. */
  decidingRound: Array<{ candidacyId: string; votes: number; isWinner: boolean }>;
  currentSnapshotId: string | null;
  isTestData: boolean;
  source: { id: string; name: string; url: string | null };
}

const partyOf = (name: string | null | undefined): PartyCode => majorParty(name) ?? 'O';
export const marketRaceCode = (scope: string, state: string | null, district: string | null) => (scope === 'STATE_SENATE' ? `${state}-SEN` : `${state}-${district}`);

/** Every federal race of a year's general election from the results source, by code. A runoff stays on its November race. */
export async function loadRaces(db: PrismaClient, year: number, config: ReadConfig): Promise<Race[]> {
  const contests = await db.contest.findMany({
    where: {
      office: { in: ['US_SENATE', 'US_HOUSE'] }, stateCode: { not: null }, electionEvent: { cycle: year, type: 'GENERAL' },
      source: servableSourceWhere({ ...config, mockEnabled: false, staleAfterSeconds: 0 }),
    },
    select: {
      id: true, office: true, stateCode: true, districtCode: true, currentSnapshotId: true,
      source: { select: { id: true, name: true, homepageUrl: true } },
      candidacies: {
        orderBy: [{ ballotOrder: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        select: { id: true, personId: true, ballotName: true, ballotStatus: true, fecCandidateId: true, person: { select: { displayName: true } }, party: { select: { name: true } } },
      },
      raceCalls: { where: config.showTestData ? {} : { isTestData: false }, orderBy: { calledAt: 'asc' }, include: { source: { select: { name: true } } } },
      certificationEvents: { include: { ingestionRun: { select: { id: true, metadata: true } } } },
      rankedChoiceRounds: { select: { candidacyId: true, votes: true, isWinner: true } },
      currentSnapshot: { select: { rawArtifact: { select: { metadata: true } } } },
    },
  });
  return contests.map((contest): Race => {
    const office = contest.office === 'US_SENATE' ? 'senate' : 'house';
    const state = contest.stateCode!;
    const code = office === 'senate' ? `${state}-SEN` : `${state}-${contest.districtCode}`;
    const running = contest.candidacies.filter((candidacy) => candidacy.ballotStatus !== 'WITHDRAWN' && candidacy.ballotStatus !== 'DISQUALIFIED');
    const onBallot = running.filter((candidacy) => candidacy.ballotStatus !== 'WRITE_IN');
    const advanced = contest.raceCalls.some((call) => call.kind === 'ADVANCED' && !call.retractedAt);
    const parties = new Map(contest.candidacies.map((candidacy) => [candidacy.id, partyOf(candidacy.party?.name)]));
    const people = new Map(contest.candidacies.map((candidacy) => [candidacy.id, candidacy.personId]));
    const certified = currentEvent(contest.certificationEvents)?.certification === 'CERTIFIED';
    const calls = contest.raceCalls.map((call): ReplayCall => ({
      code, kind: call.kind === 'ADVANCED' ? 'runoff' : 'winner', candidateId: people.get(call.candidacyId)!, party: parties.get(call.candidacyId)!, at: epoch(call.calledAt),
      sourceTime: call.calledAtSource, calledBy: `${call.source.name} decision desk`, retractedAt: call.retractedAt ? epoch(call.retractedAt) : null,
    }));
    return {
      contestId: contest.id, code, office, state, district: office === 'house' ? contest.districtCode : null,
      kind: onBallot.length <= 1 ? 'unopposed' : advanced ? 'runoff' : RANKED_CHOICE_STATES.has(state) ? 'ranked-choice' : 'normal',
      polls: POLL_CLOSINGS.get(state) ?? null,
      candidates: contest.candidacies.map((candidacy) => ({
        candidacyId: candidacy.id, id: candidacy.personId, name: candidacy.ballotName ?? candidacy.person.displayName,
        party: partyOf(candidacy.party?.name), partyLabel: candidacy.party?.name ?? 'No party listed', fecId: candidacy.fecCandidateId,
      })),
      certified, stateTotal: certified && certificationRecord(contest.currentSnapshot?.rawArtifact?.metadata)?.countsFrom === 'STATE',
      calls: calls.filter((call) => call.kind === 'winner'),
      advanced: calls.filter((call) => call.kind === 'runoff'),
      decidingRound: contest.rankedChoiceRounds.map((row) => ({ ...row, votes: Number(row.votes) })),
      currentSnapshotId: contest.currentSnapshotId,
      isTestData: contest.raceCalls.some((call) => call.isTestData),
      source: { id: contest.source!.id, name: contest.source!.name, url: contest.source!.homepageUrl },
    };
  }).sort((a, b) => a.code.localeCompare(b.code));
}

/** The race's call that stands: the newest one not withdrawn. */
export const standingCall = (race: Race) => race.calls.filter((call) => call.retractedAt === null).at(-1) ?? null;

/** One stored count of a race, or of one of its counties. */
export interface StoredCount {
  contestId: string;
  snapshotId: string;
  at: number;
  isTestData: boolean;
  /** The race's whole vote, write-ins with no name included. */
  total: number;
  candidacyIds: string[];
  votes: number[];
}

/**
 * A count's "as of" time, as the live results show it: the source's own. A time later than when we received the
 * count, or more than 30 minutes earlier, cannot be when it became true, so the time we received it stands in.
 */
const AS_OF = Prisma.sql`CASE
  WHEN s.source_updated_at IS NULL OR s.source_updated_at > s.received_at OR s.source_updated_at < s.received_at - interval '30 minutes' THEN s.received_at
  ELSE s.source_updated_at END`;
const published = (config: ReadConfig) => Prisma.sql`s.publication_status IN ('PUBLISHED', 'SUPERSEDED') ${config.showTestData ? Prisma.empty : Prisma.sql`AND NOT s.is_test_data AND NOT s.is_mock`}`;

/** Race-level counts in the order they were published, by contest. The last one is the race's current result. */
export async function loadCounts(db: PrismaClient, races: Race[], config: ReadConfig, scope: 'all' | 'current' = 'all'): Promise<Map<string, StoredCount[]>> {
  const ids = scope === 'current' ? races.flatMap((race) => race.currentSnapshotId ?? []) : races.map((race) => race.contestId);
  const rows = await db.$queryRaw<StoredCount[]>`
    SELECT s.contest_id AS "contestId", s.id AS "snapshotId", ceil(extract(epoch FROM ${AS_OF}))::float8 AS "at", (s.is_test_data OR s.is_mock) AS "isTestData",
      coalesce(m.votes_counted, 0)::float8 AS "total", v.ids AS "candidacyIds", v.votes
    FROM result_snapshots s
    JOIN contest_metrics m ON m.snapshot_id = s.id
    JOIN reporting_units u ON u.id = m.reporting_unit_id AND u.parent_id IS NULL
    CROSS JOIN LATERAL (
      SELECT array_agg(c.candidacy_id) AS ids, array_agg(c.votes::float8) AS votes
      FROM candidate_votes c WHERE c.snapshot_id = s.id AND c.reporting_unit_id = u.id AND c.vote_type = 'TOTAL'
    ) v
    WHERE ${scope === 'current' ? Prisma.sql`s.id` : Prisma.sql`s.contest_id`} = ANY(${ids}) AND ${published(config)} AND v.ids IS NOT NULL
    ORDER BY s.contest_id, coalesce(s.published_at, s.received_at), s.received_at`;
  const byContest = new Map<string, StoredCount[]>();
  for (const row of rows) {
    const counts = byContest.get(row.contestId);
    if (!counts) byContest.set(row.contestId, [row]);
    // Counts were published in order, so a time that steps back is the source's mistake.
    else counts.push({ ...row, at: Math.max(row.at, counts.at(-1)!.at) });
  }
  return byContest;
}

export interface CountyCount extends Omit<StoredCount, 'at' | 'isTestData'> { fips: string; name: string }

/** Every county of every stored count of some races. */
export async function loadCounties(db: PrismaClient, races: Race[], config: ReadConfig): Promise<CountyCount[]> {
  return db.$queryRaw<CountyCount[]>`
    SELECT s.contest_id AS "contestId", s.id AS "snapshotId", g.county_fips AS "fips", g.name, coalesce(m.votes_counted, 0)::float8 AS "total", v.ids AS "candidacyIds", v.votes
    FROM result_snapshots s
    JOIN contest_metrics m ON m.snapshot_id = s.id
    JOIN reporting_units u ON u.id = m.reporting_unit_id AND u.type = 'COUNTY'
    JOIN geography_units g ON g.id = u.geography_unit_id AND g.county_fips IS NOT NULL
    CROSS JOIN LATERAL (
      SELECT array_agg(c.candidacy_id) AS ids, array_agg(c.votes::float8) AS votes
      FROM candidate_votes c WHERE c.snapshot_id = s.id AND c.reporting_unit_id = u.id AND c.vote_type = 'TOTAL'
    ) v
    WHERE s.contest_id = ANY(${races.map((race) => race.contestId)}) AND ${published(config)} AND v.ids IS NOT NULL
    ORDER BY g.county_fips`;
}

/**
 * When each chamber's feed was read and answered. Every read has a row in `ingestion_runs`: a failed one answered
 * nothing, and a partial one names the chamber it missed. A pass over a few states only is not a read of the feed,
 * and neither is a certification somebody typed in.
 */
export async function loadFeedReads(db: PrismaClient, sourceIds: string[], from: number, to: number): Promise<Record<Race['office'], FeedRead[]>> {
  const rows = await db.$queryRaw<Array<{ at: number; finals: boolean; noSenate: boolean; noHouse: boolean }>>`
    SELECT ceil(extract(epoch FROM started_at))::float8 AS "at", coalesce(metadata->>'mode' = 'finals', false) AS "finals",
      coalesce(error_summary LIKE '%Senate aggregate:%', false) AS "noSenate", coalesce(error_summary LIKE '%House aggregate:%', false) AS "noHouse"
    FROM ingestion_runs
    WHERE source_id = ANY(${sourceIds}) AND status IN ('SUCCEEDED', 'PARTIAL')
      AND started_at BETWEEN ${stamp(from)} AND ${stamp(to)}
      AND metadata->>'mode' IS DISTINCT FROM 'certification' AND (metadata->>'mode' IS DISTINCT FROM 'finals' OR metadata->>'states' = 'all')
    ORDER BY started_at`;
  return { senate: rows.filter((row) => !row.noSenate), house: rows.filter((row) => !row.noHouse) };
}

/** The sources whose reads fill a race's record: the results source, and the rehearsal's when test data is shown. */
export async function feedSourceIds(db: PrismaClient, races: Race[], config: ReadConfig): Promise<string[]> {
  const ids = [...new Set(races.map((race) => race.source.id))];
  if (!config.showTestData) return ids;
  const rehearsal = await db.dataSource.findMany({ where: { isMock: true, resultSnapshots: { some: { contest: { sourceId: { in: ids } } } } }, select: { id: true } });
  return [...ids, ...rehearsal.map((source) => source.id)];
}

/* ------------------------------------------------ Prices ------------------------------------------------ */

export interface StoredPrice {
  code: string;
  ticker: string;
  outcome: string;
  price: number;
  midpoint: boolean;
  hour: number;
  fetchedAt: number;
  isTestData: boolean;
}

const priceColumns = Prisma.sql`p.scope::text AS "scope", p.state_code AS "state", p.district_code AS "district", p.source_market_id AS "ticker", p.outcome, p.price::float8 AS "price",
  p.price_type = 'MIDPOINT' AS "midpoint", extract(epoch FROM p.captured_hour)::float8 AS "hour", ceil(extract(epoch FROM p.fetched_at))::float8 AS "fetchedAt", d.is_mock AS "isTestData"`;
const racePrices = (config: ReadConfig) => Prisma.sql`p.provider = 'KALSHI' AND p.scope IN ('STATE_SENATE', 'HOUSE_DISTRICT') ${config.showTestData ? Prisma.empty : Prisma.sql`AND NOT d.is_mock`}`;
type PriceRow = Omit<StoredPrice, 'code'> & { scope: string; state: string | null; district: string | null };
// Stored prices carry a state and district but no contest, so a race is matched by its code.
const withCode = ({ scope, state, district, ...row }: PriceRow): StoredPrice => ({ code: marketRaceCode(scope, state, district), ...row });

/** Every hourly price of the year's races in a stretch of time, or of one race, in order. */
export async function loadPrices(db: PrismaClient, from: number, to: number, config: ReadConfig, race?: Race): Promise<StoredPrice[]> {
  const only = race ? Prisma.sql`AND p.scope = ${race.office === 'senate' ? 'STATE_SENATE' : 'HOUSE_DISTRICT'}::"MarketScope" AND p.state_code = ${race.state} AND p.district_code IS NOT DISTINCT FROM ${race.district}` : Prisma.empty;
  const rows = await db.$queryRaw<PriceRow[]>`
    SELECT ${priceColumns} FROM market_snapshots p JOIN data_sources d ON d.id = p.source_id
    WHERE ${racePrices(config)} AND p.captured_hour BETWEEN ${stamp(from)} AND ${stamp(to)} ${only}
    ORDER BY p.captured_hour`;
  return rows.map(withCode);
}

/** Each market's newest price fetched at or before a moment, and no older than `maxAge` seconds. */
export async function loadNewestPrices(db: PrismaClient, at: number, maxAge: number, config: ReadConfig): Promise<StoredPrice[]> {
  const rows = await db.$queryRaw<PriceRow[]>`
    SELECT DISTINCT ON (p.source_market_id) ${priceColumns} FROM market_snapshots p JOIN data_sources d ON d.id = p.source_id
    WHERE ${racePrices(config)} AND p.captured_hour BETWEEN ${stamp(at - maxAge - 3600)} AND ${stamp(at)}
      AND p.fetched_at BETWEEN ${stamp(at - maxAge)} AND ${stamp(at)}
    ORDER BY p.source_market_id, p.fetched_at DESC`;
  return rows.map(withCode);
}

/** Which of some races ever had a price stored before a moment. */
export async function racesWithMarkets(db: PrismaClient, races: Race[], at: number, config: ReadConfig): Promise<Set<string>> {
  if (races.length === 0) return new Set();
  const rows = await db.$queryRaw<Array<{ code: string }>>`
    SELECT r.code FROM unnest(${races.map((race) => race.code)}::text[], ${races.map((race) => race.office === 'senate' ? 'STATE_SENATE' : 'HOUSE_DISTRICT')}::text[],
      ${races.map((race) => race.state)}::text[], ${races.map((race) => race.district ?? '')}::text[]) AS r(code, scope, state, district)
    WHERE EXISTS (
      SELECT 1 FROM market_snapshots p JOIN data_sources d ON d.id = p.source_id
      WHERE ${racePrices(config)} AND p.scope = r.scope::"MarketScope" AND p.state_code = r.state AND coalesce(p.district_code, '') = r.district
        AND p.captured_hour <= ${stamp(at)}
    )`;
  return new Set(rows.map((row) => row.code));
}

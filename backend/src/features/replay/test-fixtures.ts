/** A small night in a test database, under a source of its own so it never touches another suite's rows. */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { NIGHT_START } from './night.js';

/** Minutes after 6:00 PM ET on Nov 3, as epoch seconds. */
export const minute = (minutes: number) => NIGHT_START + minutes * 60;
const date = (at: number) => new Date(at * 1000);

type Votes = Record<string, number>;
interface CountInput {
  at: number;
  votes: Votes;
  /** Votes in the total that no listed candidate got. */
  unnamed?: number;
  counties?: Record<string, Votes>;
  isTestData?: boolean;
  /** The source's own time, when it is not the time we received the count. */
  sourceAt?: number;
}
interface RaceInput {
  code: string;
  candidates: Array<{ name: string; party: string | null; fecId?: string }>;
  counts: CountInput[];
  calls?: Array<{ name: string; at: number; kind?: 'WINNER' | 'ADVANCED'; retractedAt?: number; isTestData?: boolean; sourceTime?: boolean }>;
  /** 'undone' is a certification an admin took back. */
  certified?: boolean | 'undone';
  /** The round that decided the race; the first name won. */
  decidingRound?: Votes;
}

const COUNTIES: Record<string, string> = { '33011': 'Hillsborough', '33015': 'Rockingham' };

export async function createNight(db: PrismaClient, key: string) {
  await removeNight(db, key);
  const source = await db.dataSource.create({ data: { key, name: 'Test results', type: 'LICENSED_PROVIDER', attributionText: 'Test', isEnabled: true, lastSuccessfulAt: new Date() } });
  const market = await db.dataSource.create({ data: { key: `${key}-market`, name: 'Test market', type: 'OTHER', attributionText: 'Test', isEnabled: true } });
  const version = await db.geographyVersion.create({ data: { name: key, vintage: key, sourceUrl: 'https://example.com', sha256: key } });
  const geographies = new Map<string, string>();
  for (const [fips, name] of Object.entries(COUNTIES)) {
    geographies.set(fips, (await db.geographyUnit.create({ data: { versionId: version.id, type: 'COUNTY', geoid: fips, name, stateCode: fips.slice(0, 2), countyFips: fips } })).id);
  }
  const election = await db.electionEvent.create({ data: { name: key, electionDate: date(NIGHT_START), type: 'GENERAL', cycle: 2026, sourceId: source.id, sourceElectionId: key } });
  const parties = new Map<string, string>();

  const addRace = async (race: RaceInput) => {
    const [state, district] = race.code.split('-');
    const contest = await db.contest.create({
      data: { electionEventId: election.id, sourceId: source.id, sourceContestId: race.code, name: race.code, office: district === 'SEN' ? 'US_SENATE' : 'US_HOUSE', stateCode: state, districtCode: district === 'SEN' ? null : district },
    });
    const ids = new Map<string, string>();
    for (const [ballotOrder, candidate] of race.candidates.entries()) {
      if (candidate.party && !parties.has(candidate.party)) parties.set(candidate.party, (await db.party.create({ data: { name: candidate.party, sourceCode: key } })).id);
      const candidacy = await db.candidacy.create({
        data: {
          ballotName: candidate.name, ballotOrder, ballotStatus: 'BALLOT_CONFIRMED', fecCandidateId: candidate.fecId, source: { connect: { id: source.id } }, contest: { connect: { id: contest.id } },
          ...(candidate.party ? { party: { connect: { id: parties.get(candidate.party)! } } } : {}),
          person: { create: { displayName: candidate.name, normalizedName: `${key} ${candidate.name}` } },
        },
      });
      ids.set(candidate.name, candidacy.id);
    }
    const root = await db.reportingUnit.create({ data: { sourceId: source.id, sourceUnitId: race.code, name: race.code, type: 'DISTRICT' } });
    const counties = new Map<string, string>();
    for (const fips of new Set(race.counts.flatMap((count) => Object.keys(count.counties ?? {})))) {
      counties.set(fips, (await db.reportingUnit.create({ data: { sourceId: source.id, sourceUnitId: `${race.code} ${fips}`, name: `${COUNTIES[fips]} (part)`, type: 'COUNTY', parentId: root.id, geographyUnitId: geographies.get(fips)! } })).id);
    }
    let current: string | null = null;
    for (const count of race.counts) {
      const units: Array<[string, Votes, number]> = [[root.id, count.votes, count.unnamed ?? 0], ...Object.entries(count.counties ?? {}).map(([fips, votes]): [string, Votes, number] => [counties.get(fips)!, votes, 0])];
      const snapshot = await db.resultSnapshot.create({
        data: {
          contestId: contest.id, sourceId: source.id, payloadSha256: randomUUID(), publicationStatus: 'PUBLISHED', isTestData: count.isTestData ?? false,
          sourceUpdatedAt: date(count.sourceAt ?? count.at), receivedAt: date(count.at), publishedAt: date(count.at + 2),
          contestMetrics: { create: units.map(([reportingUnitId, votes, unnamed]) => ({ reportingUnitId, votesCounted: Object.values(votes).reduce((sum, value) => sum + value, unnamed) })) },
          candidateVotes: { create: units.flatMap(([reportingUnitId, votes]) => Object.entries(votes).map(([candidate, value]) => ({ reportingUnitId, candidacyId: ids.get(candidate)!, votes: value }))) },
        },
      });
      if (!count.isTestData) current = snapshot.id;
    }
    await db.contest.update({ where: { id: contest.id }, data: { currentSnapshotId: current } });
    await db.raceCall.createMany({
      data: (race.calls ?? []).map((call) => ({
        contestId: contest.id, sourceId: source.id, candidacyId: ids.get(call.name)!, kind: call.kind ?? 'WINNER', calledAt: date(call.at), firstSeenAt: date(call.at + 20),
        calledAtSource: call.sourceTime ?? true, retractedAt: call.retractedAt ? date(call.retractedAt) : null, isTestData: call.isTestData ?? false,
      })),
    });
    const event = { contestId: contest.id, sourceId: source.id, type: 'CERTIFIED', certification: 'CERTIFIED', effectiveAt: date(minute(30_000)), sourceUrl: 'https://example.com' } as const;
    if (race.certified) {
      // An admin's entry is a run of its own, and must not pass for a read of the feed.
      const entry = async (metadata: Prisma.InputJsonObject) => (await db.ingestionRun.create({ data: { sourceId: source.id, status: 'SUCCEEDED', parserVersion: 'test', startedAt: date(minute(140)), metadata: { mode: 'certification', ...metadata } } })).id;
      const recorded = await entry({});
      await db.certificationEvent.create({ data: { ...event, ingestionRunId: recorded } });
      if (race.certified === 'undone') await db.certificationEvent.create({ data: { ...event, ingestionRunId: await entry({ undoes: recorded }) } });
    }
    const round = Object.entries(race.decidingRound ?? {});
    await db.rankedChoiceRound.createMany({ data: round.map(([candidate, votes], index) => ({ contestId: contest.id, candidacyId: ids.get(candidate)!, round: 2, votes, isWinner: index === 0, sourceUrl: 'https://example.com' })) });
    return { contestId: contest.id, candidacies: ids };
  };

  /** A read of the feed every minute from `from` to `to`. */
  const addReads = (from: number, to: number, status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED' = 'SUCCEEDED', errorSummary?: string) => db.ingestionRun.createMany({
    data: Array.from({ length: to - from + 1 }, (_, index) => ({ sourceId: source.id, status, parserVersion: 'test', startedAt: date(minute(from + index)), errorSummary })),
  });
  const addPrice = async (code: string, side: string, price: number, at: number, extra: Partial<Prisma.MarketSnapshotUncheckedCreateInput> = {}) => {
    const [state, district] = code.split('-');
    await db.marketSnapshot.create({
      data: {
        sourceId: market.id, provider: 'KALSHI', scope: district === 'SEN' ? 'STATE_SENATE' : 'HOUSE_DISTRICT', sourceEventId: `${key}-${code}`, sourceMarketId: `${key}-${code}-${side}`,
        outcome: side === 'D' ? 'Democratic Party' : side === 'R' ? 'Republican Party' : side, stateCode: state, districtCode: district === 'SEN' ? null : district,
        priceType: 'MIDPOINT', price, capturedHour: date(Math.floor(at / 3600) * 3600), fetchedAt: date(at), ...extra,
      },
    });
  };
  return { sourceId: source.id, addRace, addReads, addPrice };
}

export async function removeNight(db: PrismaClient, key: string) {
  const sources = await db.dataSource.findMany({ where: { key: { in: [key, `${key}-market`] } }, select: { id: true } });
  const sourceId = { in: sources.map((source) => source.id) };
  await db.marketSnapshot.deleteMany({ where: { sourceId } });
  await db.contest.updateMany({ where: { sourceId }, data: { currentSnapshotId: null } });
  await db.resultSnapshot.deleteMany({ where: { sourceId } });
  await db.contest.deleteMany({ where: { sourceId } });
  await db.electionEvent.deleteMany({ where: { sourceId } });
  await db.reportingUnit.deleteMany({ where: { sourceId, parentId: { not: null } } });
  await db.reportingUnit.deleteMany({ where: { sourceId } });
  await db.ingestionRun.deleteMany({ where: { sourceId } });
  await db.person.deleteMany({ where: { normalizedName: { startsWith: `${key} ` } } });
  await db.party.deleteMany({ where: { sourceCode: key } });
  await db.geographyVersion.deleteMany({ where: { name: key } });
  await db.dataSource.deleteMany({ where: { id: sourceId } });
}

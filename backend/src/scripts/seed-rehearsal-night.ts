#!/usr/bin/env tsx
/**
 * Fills a LOCAL database with an invented election night, to build and test the replay, count and scorecard screens.
 *
 *   npx tsx src/scripts/seed-rehearsal-night.ts <saved /api/v1/bootstrap file> [--replace]
 *
 * Real: the races, candidates, current counts and calls in the file. Invented: every earlier count, the record of
 * feed reads, one withdrawn call, the market prices and the polls. Invented rows are marked as test data and come
 * from a source named "MOCK rehearsal", so the API shows them only with CIVICAPI_ACCEPT_TEST_DATA=true.
 *
 * The random numbers are seeded: the same file always gives the same night. It writes to DATABASE_URL and
 * POLLS_DATABASE_URL, and stops unless both are on this machine.
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaClient as PollsPrismaClient, type Prisma as PollsPrisma } from '@prisma-polls/client';
import { COUNTY_GEOGRAPHY_VERSION } from '../features/election-results/civicapi/ingest.js';
import { NIGHT_START } from '../features/replay/night.js';
import { POLL_CLOSINGS } from '../features/replay/poll-closings.js';
import { MOCK_POLLS_SOURCE } from '../features/replay/scorecard-read.js';
import { CIVICAPI_SOURCE_KEY } from '../services/ballot/ballot-sync.js';
import { partyNames } from '../services/kalshi/shared.js';
import { VOTEHUB_SOURCE } from '../services/polls/votehub-client.js';
import { majorParty } from '../utils/person-name.js';

const MOCK_KEY = MOCK_POLLS_SOURCE;
const MOCK_NAME = 'MOCK rehearsal';
const MOCK_NOTE = 'TEST DATA: an invented rehearsal night, not election results.';

const MINUTE = 60;
const HOUR = 3600;
const DAY = 24 * HOUR;
/** Minutes after 6:00 PM ET on Nov 3, as epoch seconds. */
const minute = (minutes: number) => NIGHT_START + minutes * MINUTE;
const date = (at: number) => new Date(at * 1000);

/* The things the screens have to cope with, at fixed places so a tester can find them. */
/** Nothing could be read from 8:05 to 8:50 PM ET. */
const FEED_DOWN = [minute(125), minute(170)] as const;
/** The House list alone was down from 10:20 to 10:45 PM ET. */
const HOUSE_DOWN = [minute(260), minute(285)] as const;
/** One county is missing from its race from 9:30 to 10:30 PM ET. */
const COUNTY_GAP = { race: 'NH-SEN', fips: '33011', from: minute(210), to: minute(270) };
/** One county is counted twice for a quarter of an hour, so the race's count goes down at 11:15 PM ET. */
const COUNTED_TWICE = { race: 'OH-SEN', from: minute(300), to: minute(315) };
/** A call for the other side, withdrawn 21 minutes later. */
const WITHDRAWN_CALL = { race: 'IA-SEN', at: minute(310), retractedAt: minute(331) };
/** States that count for days. */
const SLOW_STATES = new Set(['AK', 'AZ', 'CA', 'CO', 'NV', 'OR', 'UT', 'WA']);
const ALWAYS_BY_COUNTY = new Set(['NH-SEN', 'NH-01', 'NH-02', 'OH-SEN', 'IA-SEN', 'ME-SEN', 'MI-SEN', 'TX-SEN']);
const CLOSEST_BY_COUNTY = 50;

/* ------------------------------------------------ The file ------------------------------------------------ */

interface FileVotes { candidacyId: string; votes: number }
interface FileRace {
  election: { id: string; name: string; electionDate: string; type: 'GENERAL' | 'RUNOFF'; cycle: number };
  contest: { id: string; sourceContestId: string; officeType: 'US_SENATE' | 'US_HOUSE'; officeTitle: string; districtCode?: string; jurisdiction: { stateCode: string } };
  reportingUnit: { id: string; sourceUnitId: string; name: string };
  candidates: Array<{ id: string; candidacyId: string; displayName: string; party: { name: string; abbreviation: string } | null; ballotOrder: number | null; isWriteIn: boolean; fecCandidateId?: string; isIncumbent: boolean }>;
  candidateResults: FileVotes[];
  totalVotes: number;
  updatedAt: string;
  calls: Array<{ candidacyId: string; kind: 'WINNER' | 'ADVANCED'; calledAt: string; calledAtIsSourceTime: boolean }>;
  finalStatus?: { lastChangedAt: string };
  reportingUnitResults: Array<{ reportingUnit: { id: string; sourceUnitId: string; name: string; countyFips: string }; candidateResults: FileVotes[]; totalVotes: number }>;
}

const codeOf = ({ contest }: FileRace) => `${contest.jurisdiction.stateCode}-${contest.officeType === 'US_SENATE' ? 'SEN' : contest.districtCode}`;
const byVotes = (race: FileRace) => {
  const votes = new Map(race.candidateResults.map((row) => [row.candidacyId, row.votes]));
  return race.candidates.map((candidate) => ({ ...candidate, side: majorParty(candidate.party?.name), votes: votes.get(candidate.candidacyId) ?? 0 })).sort((a, b) => b.votes - a.votes);
};
/** The winner's lead over the runner-up, in points. */
const leadOf = (race: FileRace) => {
  const [first, second] = byVotes(race);
  return second && race.totalVotes > 0 ? ((first.votes - second.votes) / race.totalVotes) * 100 : 100;
};

/* ------------------------------------------------ Random numbers ------------------------------------------------ */

/** A random number generator for one purpose ("votes NH-01"), so adding a race does not change another's night. */
function randomFor(purpose: string) {
  let state = createHash('sha256').update(purpose).digest().readUInt32LE(0);
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const between = (low: number, high: number) => low + (high - low) * next();
  return {
    next, between,
    /** About normal: mean 0, standard deviation 1. */
    normal: () => Array.from({ length: 12 }, next).reduce((sum, value) => sum + value, -6),
  };
}

let ids = 0;
/** The same ids on every run. */
const newId = () => createHash('sha256').update(`rehearsal ${ids++}`).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');

/* ------------------------------------------------ The feed ------------------------------------------------ */

/** One read every 30 seconds until Nov 12, then one every 6 hours, as the real reader did. */
function feedReads(until: number) {
  const random = randomFor('feed');
  const reads: Array<{ at: number; senate: boolean; house: boolean; finals: boolean }> = [];
  const finalsFrom = NIGHT_START + 8 * DAY + 19 * HOUR;
  for (let at = minute(-30); at < finalsFrom; at += 30) {
    const down = (at >= FEED_DOWN[0] && at < FEED_DOWN[1]) || random.next() < 0.02;
    reads.push({ at, finals: false, senate: !down, house: !down && !(at >= HOUSE_DOWN[0] && at < HOUSE_DOWN[1]) });
  }
  for (let at = finalsFrom; at <= until; at += 6 * HOUR) reads.push({ at, senate: true, house: true, finals: true });
  return reads;
}
type Reads = ReturnType<typeof feedReads>;

/** The first read at or after a moment that saw the chamber, or null when the record ends first. */
function firstRead(times: number[], at: number): number | null {
  let [low, high] = [0, times.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle] < at) low = middle + 1;
    else high = middle;
  }
  return times[low] ?? null;
}

/* ------------------------------------------------ One race's count ------------------------------------------------ */

interface UnitCount { unitId: string; votes: Map<string, number>; total: number }
interface Count { at: number; units: UnitCount[] }

/** The moments a race's count moved, and the share counted at each: fast on the night, slow after, done at the last change. */
function countingCurve(race: FileRace, byCounty: boolean): Array<{ at: number; share: number }> {
  const random = randomFor(`curve ${codeOf(race)}`);
  const state = race.contest.jurisdiction.stateCode;
  const slow = SLOW_STATES.has(state);
  const done = Math.ceil(Date.parse(race.finalStatus?.lastChangedAt ?? race.updatedAt) / 1000);
  const start = (POLL_CLOSINGS.get(state)?.first ?? NIGHT_START) + random.between(3, 30) * MINUTE;
  if (race.totalVotes === 0 || done <= start) return [];
  const nightEnd = Math.min(start + random.between(4, 7) * HOUR, done);
  const nightShare = nightEnd === done ? 1 : slow ? random.between(0.5, 0.78) : random.between(0.9, 0.992);
  const curve: Array<{ at: number; share: number }> = [];
  const [quick, quiet] = byCounty ? [4, 10] : [8, 20];
  for (let at = start; at < nightEnd; at += random.between(quick, quiet) * MINUTE) {
    curve.push({ at, share: (nightShare * (1 - Math.exp((-3.5 * (at - start + 5 * MINUTE)) / (nightEnd - start)))) / (1 - Math.exp(-3.5)) });
  }
  const late = Array.from({ length: slow ? 14 : 4 }, () => random.next()).sort((a, b) => a - b);
  for (const part of late) if (done - nightEnd > HOUR) curve.push({ at: nightEnd + part * (done - nightEnd), share: nightShare + (1 - nightShare) * part });
  return [...curve.filter(({ at }) => at < done - MINUTE).map(({ at, share }) => ({ at, share: Math.min(share, 1) })), { at: done, share: 1 }];
}

/**
 * The race's invented counts. Each party's votes come in at a slightly different pace, so the margin shifts. A race
 * read by county adds up its counties, each at its own pace, so the two always agree.
 */
function inventCounts(race: FileRace, byCounty: boolean, seen: number[]): Count[] {
  const code = codeOf(race);
  const random = randomFor(`votes ${code}`);
  const lean = random.between(-0.1, 0.1);
  const pace = new Map(race.candidates.map((candidate) => {
    const side = majorParty(candidate.party?.name);
    return [candidate.candidacyId, 1 + (side === 'D' ? lean : side === 'R' ? -lean : 0)];
  }));
  const partial = (rows: FileVotes[], total: number, share: number, delay: number) => {
    const votes = new Map(rows.map((row) => [row.candidacyId, Math.round(row.votes * share ** (delay * (pace.get(row.candidacyId) ?? 1)))]));
    const unnamed = Math.max(0, total - rows.reduce((sum, row) => sum + row.votes, 0));
    return { votes, total: [...votes.values()].reduce((sum, value) => sum + value, 0) + Math.round(unnamed * share ** delay) };
  };
  const counties = byCounty ? race.reportingUnitResults.map((county) => ({ county, delay: random.between(0.5, 2) })) : [];
  const largest = [...counties].sort((a, b) => b.county.totalVotes - a.county.totalVotes)[0];
  // Votes in the race that its counties do not add up to: some states report a few centrally.
  const held = new Map<string, number>();
  for (const { county } of counties) for (const row of county.candidateResults) held.set(row.candidacyId, (held.get(row.candidacyId) ?? 0) + row.votes);
  const heldTotal = counties.reduce((sum, { county }) => sum + county.totalVotes, 0);
  const apart = race.candidateResults.map((row) => ({ candidacyId: row.candidacyId, votes: row.votes - (held.get(row.candidacyId) ?? 0) }));

  const counts: Count[] = [{ at: minute(-30), units: [{ unitId: race.reportingUnit.id, votes: new Map(race.candidates.map((candidate) => [candidate.candidacyId, 0])), total: 0 }] }];
  for (const { at: wanted, share } of countingCurve(race, byCounty)) {
    // The last change keeps its real time. Everything before it was seen at the next read that worked.
    const at = share === 1 ? wanted : firstRead(seen, wanted);
    if (at === null || (share < 1 && at <= counts.at(-1)!.at)) continue;
    const units = counties.map(({ county, delay }): UnitCount & { fips: string } => ({ unitId: county.reportingUnit.id, fips: county.reportingUnit.countyFips, ...partial(county.candidateResults, county.totalVotes, share, delay) }));
    const rest = partial(apart, race.totalVotes - heldTotal, share, 1);
    const counted = [...units, rest];
    if (code === COUNTED_TWICE.race && at >= COUNTED_TWICE.from && at < COUNTED_TWICE.to && largest) counted.push(partial(largest.county.candidateResults, largest.county.totalVotes, share, largest.delay));
    const votes = new Map(race.candidates.map(({ candidacyId }) => [candidacyId, Math.max(0, counted.reduce((sum, unit) => sum + (unit.votes.get(candidacyId) ?? 0), 0))]));
    const named = [...votes.values()].reduce((sum, value) => sum + value, 0);
    const listed = units.filter((unit) => !(code === COUNTY_GAP.race && unit.fips === COUNTY_GAP.fips && at >= COUNTY_GAP.from && at < COUNTY_GAP.to));
    counts.push({ at, units: [{ unitId: race.reportingUnit.id, votes, total: share === 1 ? race.totalVotes : Math.max(named, counted.reduce((sum, unit) => sum + unit.total, 0)) }, ...listed] });
  }
  return counts;
}

/* ------------------------------------------------ Prices ------------------------------------------------ */

interface Contract { suffix: string; outcome: string }
interface Market { scope: 'STATE_SENATE' | 'HOUSE_DISTRICT' | 'NATIONAL_HOUSE' | 'NATIONAL_SENATE'; event: string; state: string | null; district: string | null; favourite: Contract; other: Contract | null; logit: number; calledAt: number; staleFrom: number | null }

const PRICES_FROM = NIGHT_START - 8 * DAY;

/** A race's market: usually a Democratic and a Republican contract, or one for each of the top two by name. */
function inventMarket(race: FileRace): Market | null {
  const random = randomFor(`market ${codeOf(race)}`);
  const ballot = byVotes(race).filter((candidate) => !candidate.isWriteIn);
  const lead = leadOf(race);
  if (ballot.length < 2 || (lead > 50 && random.next() < 0.25)) return null;
  const [first, second] = ballot;
  const twoParty = ballot.filter((candidate) => candidate.side === 'D').length === 1 && ballot.filter((candidate) => candidate.side === 'R').length === 1 && first.side && second.side;
  const contract = (candidate: (typeof ballot)[number]): Contract => twoParty
    ? { suffix: candidate.side!, outcome: partyNames[candidate.side!] }
    : { suffix: (candidate.displayName.split(/\s+/).at(-1) ?? '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 6) + candidate.ballotOrder, outcome: candidate.displayName };
  const { officeType, districtCode, jurisdiction } = race.contest;
  const called = race.calls.find((call) => call.kind === 'WINNER')?.calledAt;
  return {
    scope: officeType === 'US_SENATE' ? 'STATE_SENATE' : 'HOUSE_DISTRICT', event: `MOCK-${codeOf(race)}`, state: jurisdiction.stateCode, district: officeType === 'US_SENATE' ? null : districtCode!,
    favourite: contract(first), other: random.next() < 0.03 ? null : contract(second),
    // The market knows most of the final margin, and is sometimes wrong in a close race.
    logit: lead / 3.5 + random.normal() * 0.9, calledAt: called ? Date.parse(called) / 1000 : NIGHT_START + 6 * DAY,
    staleFrom: random.next() < 0.01 ? NIGHT_START - 10 * HOUR : null,
  };
}

function pricesOf(market: Market, sourceId: string): Prisma.MarketSnapshotCreateManyInput[] {
  const random = randomFor(`prices ${market.event}`);
  const rows: Prisma.MarketSnapshotCreateManyInput[] = [];
  // Every 6 hours before Nov 2, then hourly, until a day and a half after the call.
  for (let hour = PRICES_FROM; hour <= Math.min(market.calledAt + 36 * HOUR, NIGHT_START + 4 * DAY); hour += hour < NIGHT_START - 2 * DAY ? 6 * HOUR : HOUR) {
    if (market.staleFrom && hour >= market.staleFrom && hour <= NIGHT_START) continue;
    const progress = Math.min(1, Math.max(0, (hour - NIGHT_START - HOUR) / Math.max(HOUR, market.calledAt - NIGHT_START - HOUR)));
    const logit = market.logit * (1 - progress) + 5 * progress + random.normal() * 0.12;
    const favourite = Math.min(0.99, Math.max(0.01, 1 / (1 + Math.exp(-logit))));
    for (const [contract, fair] of [[market.favourite, favourite], [market.other, 1 - favourite]] as const) {
      if (!contract) continue;
      const bid = Math.min(0.98, Math.max(0.01, Math.round(fair * 100 - 0.5) / 100));
      const traded = random.next() < 0.02;
      const fetchedAt = date(hour + Math.round(random.between(5, 50)));
      rows.push({
        id: newId(), sourceId, provider: 'KALSHI', scope: market.scope, sourceEventId: market.event, sourceMarketId: `${market.event}-${contract.suffix}`, outcome: contract.outcome, stateCode: market.state, districtCode: market.district,
        priceType: traded ? 'LAST_TRADE' : 'MIDPOINT', price: traded ? bid : bid + 0.005, yesBid: traded ? null : bid, yesAsk: traded ? null : bid + 0.01,
        volume: Math.round(random.between(500, 90_000)), capturedHour: date(hour), fetchedAt,
      });
    }
  }
  return rows;
}

/* ------------------------------------------------ Polls ------------------------------------------------ */

function inventPolls(race: FileRace): PollsPrisma.PollCreateInput[] {
  const code = codeOf(race);
  const random = randomFor(`polls ${code}`);
  const [first, second] = byVotes(race);
  const error = random.normal() * 2.5;
  const often = race.contest.officeType === 'US_SENATE' ? 5 : 3;
  // Some races have polls too old to average, or a single pollster.
  const kind = random.next();
  const pollsters = kind < 0.12 ? 1 : Math.round(random.between(2, often + 2));
  return Array.from({ length: pollsters }, (_, index): PollsPrisma.PollCreateInput => {
    const end = new Date(Date.UTC(2026, 9, 10 + Math.floor(random.between(0, 22))) - (kind > 0.92 ? 70 * DAY * 1000 : 0));
    const lead = leadOf(race) + error + random.normal() * 2.5;
    const decided = random.between(88, 95);
    const answers = [
      { choice: first.displayName, pct: Math.round((decided + lead) / 2), party: first.side === 'D' ? 'DEM' : first.side === 'R' ? 'REP' : null, candidateFecId: first.fecCandidateId ?? null },
      { choice: second.displayName, pct: Math.round((decided - lead) / 2), party: second.side === 'D' ? 'DEM' : second.side === 'R' ? 'REP' : null, candidateFecId: second.fecCandidateId ?? null },
    ];
    return {
      source: MOCK_KEY, externalId: `${code}-${index + 1}`, raceCode: code, office: race.contest.officeType === 'US_SENATE' ? 'SENATE' : 'HOUSE', state: code.slice(0, 2), district: race.contest.officeType === 'US_SENATE' ? null : code.slice(3),
      pollType: race.contest.officeType === 'US_SENATE' ? 'us-senator' : 'us-representative', subject: code, pollster: `MOCK Pollster ${String.fromCharCode(65 + index)}`,
      startDate: new Date(end.getTime() - 3 * DAY * 1000), endDate: end, sampleSize: Math.round(random.between(400, 1300)), population: 'LV', status: 'PUBLISHED', reviewReason: null,
      raw: { mock: true, note: MOCK_NOTE }, contentHash: createHash('sha256').update(`${code} ${index}`).digest('hex'), firstSeenAt: new Date(end.getTime() + 2 * DAY * 1000), lastSeenAt: new Date(end.getTime() + 2 * DAY * 1000),
      answers: { create: answers.map((answer, sortOrder) => ({ ...answer, sortOrder })) },
    };
  });
}

/* ------------------------------------------------ Writing ------------------------------------------------ */

function localUrl(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  const url = new URL(value);
  // "?host=" would send the connection somewhere else than the address says.
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.searchParams.has('host')) throw new Error(`${name} is not on this machine. This script only writes to localhost or 127.0.0.1.`);
  return value;
}

async function inBatches<T>(rows: T[], write: (batch: T[]) => Promise<unknown>, size = 2_500) {
  for (let from = 0; from < rows.length; from += size) await write(rows.slice(from, from + size));
}

/** Everything this script writes, and with --replace also the results, prices and polls that were there. */
async function clear(db: PrismaClient, polls: PollsPrismaClient, replace: boolean) {
  const mock = await db.dataSource.findUnique({ where: { key: MOCK_KEY } });
  const own = { source: { key: { in: [CIVICAPI_SOURCE_KEY, MOCK_KEY] } } };
  const foreign = {
    results: mock ? 0 : await db.contest.count({ where: own }),
    prices: await db.marketSnapshot.count({ where: { provider: 'KALSHI', source: { key: { not: MOCK_KEY } } } }),
    polls: await polls.poll.count({ where: { source: { not: MOCK_KEY } } }),
  };
  if (!replace && Object.values(foreign).some((count) => count > 0)) {
    throw new Error(`These databases already hold ${foreign.results} races, ${foreign.prices} prices and ${foreign.polls} polls this script did not write. Use an empty database, or add --replace to delete them.`);
  }
  await polls.poll.deleteMany({ where: replace ? {} : { source: MOCK_KEY } });
  await polls.pollSyncRun.deleteMany({ where: replace ? {} : { parserVersion: MOCK_KEY } });
  await db.marketSnapshot.deleteMany({ where: replace ? { provider: 'KALSHI' } : { source: { key: MOCK_KEY } } });
  await db.contest.updateMany({ where: own, data: { currentSnapshotId: null } });
  const races = { contest: own };
  // Votes and calls point at candidacies, so they go before the races do.
  await db.candidateVote.deleteMany({ where: { snapshot: races } });
  await db.contestMetric.deleteMany({ where: { snapshot: races } });
  await db.resultSnapshot.deleteMany({ where: races });
  await db.raceCall.deleteMany({ where: races });
  const people = (await db.candidacy.findMany({ where: races, select: { personId: true } })).map((row) => row.personId);
  await db.contest.deleteMany({ where: own });
  await db.electionEvent.deleteMany({ where: own });
  await inBatches(people, (batch) => db.person.deleteMany({ where: { id: { in: batch }, candidacies: { none: {} } } }));
  await db.reportingUnit.deleteMany({ where: { ...own, parentId: { not: null } } });
  await db.reportingUnit.deleteMany({ where: own });
  await db.ingestionRun.deleteMany({ where: { source: { key: MOCK_KEY } } });
}

async function main() {
  const file = process.argv.slice(2).find((argument) => !argument.startsWith('--'));
  if (!file) throw new Error('Usage: npx tsx src/scripts/seed-rehearsal-night.ts <saved /api/v1/bootstrap file> [--replace]');
  const db = new PrismaClient({ datasources: { db: { url: localUrl('DATABASE_URL') } } });
  const polls = new PollsPrismaClient({ datasources: { db: { url: localUrl('POLLS_DATABASE_URL') } } });
  const races = (JSON.parse(readFileSync(file, 'utf8')) as { data: { results: Array<{ data: FileRace | null }> } }).data.results.flatMap(({ data }) => data ?? []);
  const started = Date.now();
  try {
    await clear(db, polls, process.argv.includes('--replace'));

    const newest = Math.max(...races.map((race) => Date.parse(race.updatedAt))) / 1000;
    const source = await db.dataSource.upsert({
      where: { key: CIVICAPI_SOURCE_KEY },
      create: { key: CIVICAPI_SOURCE_KEY, name: 'civicAPI', type: 'OTHER', homepageUrl: 'https://civicapi.org', attributionText: 'Results from civicAPI', expectedCadenceSeconds: 30, isEnabled: true, healthStatus: 'CURRENT', lastCheckedAt: date(newest), lastSuccessfulAt: date(newest) },
      update: { isEnabled: true },
    });
    const mock = await db.dataSource.upsert({ where: { key: MOCK_KEY }, create: { key: MOCK_KEY, name: MOCK_NAME, type: 'MOCK_FIXTURE', attributionText: MOCK_NOTE, isMock: true }, update: {} });

    // The races as they stand, from the file.
    const version = await db.geographyVersion.upsert({ where: { name: COUNTY_GEOGRAPHY_VERSION }, create: { name: COUNTY_GEOGRAPHY_VERSION, vintage: '2020', sourceUrl: 'https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html', sha256: createHash('sha256').update(COUNTY_GEOGRAPHY_VERSION).digest('hex') }, update: {} });
    const counties = new Map(races.flatMap((race) => race.reportingUnitResults.map(({ reportingUnit }) => [reportingUnit.countyFips, { name: reportingUnit.name.replace(/ \(part\)$/, ''), state: race.contest.jurisdiction.stateCode }] as const)));
    await db.geographyUnit.createMany({ data: [...counties].map(([fips, county]) => ({ versionId: version.id, type: 'COUNTY' as const, geoid: fips, countyFips: fips, name: county.name, stateCode: county.state })), skipDuplicates: true });
    const geography = new Map((await db.geographyUnit.findMany({ where: { versionId: version.id, type: 'COUNTY' }, select: { id: true, geoid: true } })).map((unit) => [unit.geoid, unit.id]));
    const elections = new Map(races.map((race) => [race.election.id, race.election]));
    await db.electionEvent.createMany({ data: [...elections.values()].map((election) => ({ id: election.id, name: election.name, electionDate: new Date(election.electionDate), type: election.type, cycle: election.cycle, sourceId: source.id, sourceElectionId: election.id })) });
    const parties = new Map(races.flatMap((race) => race.candidates.flatMap(({ party }) => (party ? [[party.name, party.abbreviation] as const] : []))));
    await db.party.createMany({ data: [...parties].map(([name, abbreviation]) => ({ name, abbreviation, sourceCode: CIVICAPI_SOURCE_KEY })), skipDuplicates: true });
    const partyIds = new Map((await db.party.findMany({ where: { sourceCode: CIVICAPI_SOURCE_KEY } })).map((party) => [party.name, party.id]));
    await db.contest.createMany({
      data: races.map(({ election, contest }) => ({
        id: contest.id, electionEventId: election.id, sourceId: source.id, sourceContestId: contest.sourceContestId, name: contest.officeTitle, office: contest.officeType, officeLevel: 'FEDERAL',
        stateCode: contest.jurisdiction.stateCode, districtCode: contest.districtCode ?? null, status: 'REPORTING' as const,
      })),
    });
    const people = new Map(races.flatMap((race) => race.candidates.map((candidate) => [candidate.id, candidate.displayName] as const)));
    await inBatches([...people], (batch) => db.person.createMany({ data: batch.map(([id, displayName]) => ({ id, displayName, normalizedName: displayName.toLowerCase() })) }));
    await db.candidacy.createMany({
      data: races.flatMap((race) => race.candidates.map((candidate) => ({
        id: candidate.candidacyId, personId: candidate.id, contestId: race.contest.id, sourceId: source.id, partyId: candidate.party ? partyIds.get(candidate.party.name) : null, ballotName: candidate.displayName, ballotOrder: candidate.ballotOrder,
        ballotStatus: candidate.isWriteIn ? 'WRITE_IN' as const : 'BALLOT_CONFIRMED' as const, fecCandidateId: candidate.fecCandidateId ?? null, isIncumbent: candidate.isIncumbent,
      }))),
    });
    await db.reportingUnit.createMany({ data: races.map(({ reportingUnit: unit, contest }) => ({ id: unit.id, sourceId: source.id, sourceUnitId: unit.sourceUnitId, name: unit.name, type: contest.officeType === 'US_SENATE' ? 'STATE' as const : 'DISTRICT' as const })) });
    await inBatches(races.flatMap((race) => race.reportingUnitResults.map((county) => ({ race, unit: county.reportingUnit }))), (batch) => db.reportingUnit.createMany({
      data: batch.map(({ race, unit }) => ({ id: unit.id, sourceId: source.id, sourceUnitId: unit.sourceUnitId, name: unit.name, type: 'COUNTY' as const, parentId: race.reportingUnit.id, geographyUnitId: geography.get(unit.countyFips) })),
    }));
    await db.raceCall.createMany({
      data: races.flatMap((race) => race.calls.map((call) => ({
        contestId: race.contest.id, candidacyId: call.candidacyId, sourceId: source.id, kind: call.kind, calledAt: new Date(call.calledAt), calledAtSource: call.calledAtIsSourceTime, firstSeenAt: new Date(Date.parse(call.calledAt) + (call.calledAtIsSourceTime ? 30_000 : 0)),
      }))),
    });

    // The counts: invented up to the last change, then the real current one.
    const reads: Reads = feedReads(newest + DAY);
    await inBatches(reads, (batch) => db.ingestionRun.createMany({
      data: batch.map((read) => ({
        id: newId(), sourceId: mock.id, parserVersion: 'mock-rehearsal', startedAt: date(read.at), completedAt: date(read.at + 4), status: !read.senate ? 'FAILED' as const : !read.house ? 'PARTIAL' as const : 'SUCCEEDED' as const,
        errorSummary: !read.senate ? 'MOCK: the feed answered 502' : !read.house ? 'House aggregate: MOCK: the feed answered 502' : null, metadata: read.finals ? { mode: 'finals', states: 'all' } : { mode: 'night' },
      })),
    }));
    const closest = new Set([...races].sort((a, b) => leadOf(a) - leadOf(b)).slice(0, CLOSEST_BY_COUNTY).map(codeOf));
    const snapshots: Prisma.ResultSnapshotCreateManyInput[] = [];
    const metrics: Prisma.ContestMetricCreateManyInput[] = [];
    const votes: Prisma.CandidateVoteCreateManyInput[] = [];
    const add = (snapshotId: string, units: UnitCount[]) => {
      for (const unit of units) {
        metrics.push({ id: newId(), snapshotId, reportingUnitId: unit.unitId, votesCounted: unit.total });
        for (const [candidacyId, count] of unit.votes) votes.push({ id: newId(), snapshotId, reportingUnitId: unit.unitId, candidacyId, votes: count });
      }
    };
    const current: Array<[string, string]> = [];
    for (const race of races) {
      const code = codeOf(race);
      const seen = reads.filter((read) => (race.contest.officeType === 'US_SENATE' ? read.senate : read.house)).map((read) => read.at);
      const counts = inventCounts(race, closest.has(code) || ALWAYS_BY_COUNTY.has(code), seen);
      for (const [index, count] of counts.entries()) {
        const id = newId();
        snapshots.push({
          id, contestId: race.contest.id, sourceId: mock.id, payloadSha256: createHash('sha256').update(`${code} ${index}`).digest('hex'), publicationStatus: 'SUPERSEDED', reportingStatus: 'PARTIAL', isPartial: true, isMock: true, isTestData: true, notes: MOCK_NOTE,
          sourceUpdatedAt: date(count.at), receivedAt: date(count.at + 1), publishedAt: date(count.at + 6), countChangedAt: date(count.at),
        });
        add(id, count.units);
      }
      const id = newId();
      const asOf = new Date(race.updatedAt);
      snapshots.push({
        id, contestId: race.contest.id, sourceId: source.id, payloadSha256: createHash('sha256').update(`${code} current`).digest('hex'), publicationStatus: 'PUBLISHED', reportingStatus: 'PARTIAL', isPartial: true,
        sourceUpdatedAt: asOf, receivedAt: asOf, publishedAt: new Date(asOf.getTime() + 5_000), countChangedAt: new Date(race.finalStatus?.lastChangedAt ?? race.updatedAt),
      });
      const asUnit = (unitId: string, rows: FileVotes[], total: number): UnitCount => ({ unitId, total, votes: new Map(rows.map((row) => [row.candidacyId, row.votes])) });
      add(id, [asUnit(race.reportingUnit.id, race.candidateResults, race.totalVotes), ...race.reportingUnitResults.map((county) => asUnit(county.reportingUnit.id, county.candidateResults, county.totalVotes))]);
      current.push([race.contest.id, id]);
    }
    await inBatches(snapshots, (batch) => db.resultSnapshot.createMany({ data: batch }));
    await inBatches(metrics, (batch) => db.contestMetric.createMany({ data: batch }));
    await inBatches(votes, (batch) => db.candidateVote.createMany({ data: batch }));
    await db.$executeRaw`UPDATE contests SET current_snapshot_id = c.snapshot_id FROM unnest(${current.map(([contest]) => contest)}::text[], ${current.map(([, snapshot]) => snapshot)}::text[]) AS c(contest_id, snapshot_id) WHERE contests.id = c.contest_id`;

    const withdrawn = races.find((race) => codeOf(race) === WITHDRAWN_CALL.race);
    if (withdrawn) {
      await db.raceCall.create({ data: { contestId: withdrawn.contest.id, candidacyId: byVotes(withdrawn)[1].candidacyId, sourceId: mock.id, kind: 'WINNER', calledAt: date(WITHDRAWN_CALL.at), calledAtSource: true, firstSeenAt: date(WITHDRAWN_CALL.at + 30), retractedAt: date(WITHDRAWN_CALL.retractedAt), isTestData: true } });
    }

    // Prices and polls.
    const control = (scope: Market['scope'], event: string, seats: FileRace[]): Market => {
      const won = (side: 'D' | 'R') => seats.filter((race) => byVotes(race)[0]?.side === side).length;
      const [first, second] = won('D') >= won('R') ? (['D', 'R'] as const) : (['R', 'D'] as const);
      return { scope, event, state: null, district: null, favourite: { suffix: first, outcome: partyNames[first] }, other: { suffix: second, outcome: partyNames[second] }, logit: 0.8, calledAt: NIGHT_START + 3 * DAY, staleFrom: null };
    };
    const markets = [
      ...races.flatMap((race) => inventMarket(race) ?? []),
      control('NATIONAL_HOUSE', 'MOCK-HOUSE', races.filter((race) => race.contest.officeType === 'US_HOUSE')),
      control('NATIONAL_SENATE', 'MOCK-SENATE', races.filter((race) => race.contest.officeType === 'US_SENATE')),
    ];
    const prices = markets.flatMap((market) => pricesOf(market, mock.id));
    await inBatches(prices, (batch) => db.marketSnapshot.createMany({ data: batch }), 1_500);
    const polled = races.filter((race) => race.candidates.length > 1 && (race.contest.officeType === 'US_SENATE' || closest.has(codeOf(race)) || ALWAYS_BY_COUNTY.has(codeOf(race)))).flatMap(inventPolls);
    for (const poll of polled) await polls.poll.create({ data: poll });
    // The polls endpoints answer only once a sync has finished.
    await polls.pollSyncRun.create({ data: { source: VOTEHUB_SOURCE, parserVersion: MOCK_KEY, status: 'SUCCEEDED', startedAt: date(NIGHT_START), completedAt: date(NIGHT_START), metadata: { mock: true, note: MOCK_NOTE } } });
    await db.$executeRaw`ANALYZE`;

    console.log(`Wrote ${races.length} races, ${snapshots.length} counts (${snapshots.length - races.length} invented), ${votes.length} vote rows, ${reads.length} feed reads, ${prices.length} prices and ${polled.length} polls in ${Math.round((Date.now() - started) / 1000)} s.`);
    console.log([
      'What to look for, in Eastern time on Nov 3:',
      '  8:05 to 8:50 PM: nothing could be read, so every race still counting has a gap',
      '  10:20 to 10:45 PM: only the House list was down',
      `  ${COUNTY_GAP.race}: ${counties.get(COUNTY_GAP.fips)?.name ?? COUNTY_GAP.fips} is missing from 9:30 to 10:30 PM`,
      `  ${COUNTED_TWICE.race}: one county is counted twice from 11:00 PM, and the count goes down after 11:15 PM`,
      `  ${WITHDRAWN_CALL.race}: a call at 11:10 PM is withdrawn at 11:31 PM`,
      'To see it, start the API with CIVICAPI_ACCEPT_TEST_DATA=true.',
    ].join('\n'));
  } finally {
    await Promise.all([db.$disconnect(), polls.$disconnect()]);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

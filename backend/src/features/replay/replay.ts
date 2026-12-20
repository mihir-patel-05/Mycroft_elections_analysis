/** The replay's four answers: the night, its prices, one race, and how the count came in. */
import type { PrismaClient } from '@prisma/client';
import { envelope, type SourceNote, type V1Envelope } from '../../utils/v1-http.js';
import { stateNames } from '../../services/kalshi/shared.js';
import type { CountData, CountRow, GapRange, OfficeCode, PricePointValue, ReplayContest, ReplayData, ReplayPricesData, ReplayRaceData } from './contracts.js';
import {
  feedSourceIds, loadCounties, loadCounts, loadFeedReads, loadPrices, loadRaces, standingCall,
  type CountyCount, type Race, type RaceCandidate, type ReadConfig, type StoredCount, type StoredPrice,
} from './load.js';
import {
  buildFrames, changesOnly, countyGaps, framePoints, marginShift, mergeGaps, milestone, NIGHT_START, raceGaps, sumSeries, totals, unreadStretches, wentDown,
  type CountAt, type TotalPoint,
} from './night.js';
import { contractSide } from './scorecard.js';

export const REPLAY_YEAR = 2026;
/** Years we show results for but did not record as they came in. */
export const YEARS_WITHOUT_NIGHT = new Set([2018, 2020, 2022, 2024]);
const FIRST_NIGHT_SECONDS = 12 * 3600;
const PRICES_AFTER_CALL_SECONDS = 24 * 3600;
export const iso = (at: number) => new Date(at * 1000).toISOString();

/** Votes the feed counts in a race's total without naming anyone. */
const UNNAMED: RaceCandidate = { candidacyId: 'other-write-ins', id: 'other-write-ins', name: 'Other write-ins', party: 'O', partyLabel: 'Write-in', fecId: null };

interface NightCount extends CountAt { snapshotId: string }

/** One race of the night, with its counts lined up with its candidates. */
interface NightRace {
  race: Race;
  candidates: RaceCandidate[];
  counts: NightCount[];
  changes: NightCount[];
  final: NightCount;
  gaps: GapRange[];
  isTestData: boolean;
}

interface Night { races: NightRace[]; withoutResult: string[]; isMockData: boolean }

const aligned = (candidates: RaceCandidate[], count: Pick<StoredCount, 'candidacyIds' | 'votes' | 'total'>) => {
  const votes = new Map(count.candidacyIds.map((id, index) => [id, count.votes[index]]));
  const named = count.votes.reduce((sum, value) => sum + value, 0);
  return candidates.map((candidate) => (candidate === UNNAMED ? Math.max(0, count.total - named) : votes.get(candidate.candidacyId) ?? 0));
};
const hasUnnamed = (count: Pick<StoredCount, 'votes' | 'total'>) => count.total > count.votes.reduce((sum, value) => sum + value, 0);

/** When votes began to come in: the state's first polls closing. */
const countingFrom = (race: Race) => race.polls?.first ?? NIGHT_START;

/** Some races of the year with every count stored for them, and the gaps in each. */
async function loadNight(db: PrismaClient, races: Race[], config: ReadConfig, counties: CountyCount[] = []): Promise<Night> {
  const stored = await loadCounts(db, races, config);
  const newest = Math.max(NIGHT_START, ...[...stored.values()].map((counts) => counts.at(-1)!.at));
  const reads = await loadFeedReads(db, await feedSourceIds(db, races, config), NIGHT_START - 86_400, newest + 86_400);
  const stretches = Object.fromEntries((['senate', 'house'] as const).map((office) => {
    // With no record of the reads, the counts themselves are the only sign that anyone was reading.
    const seen = reads[office].length > 0 ? reads[office] : races.filter((race) => race.office === office).flatMap((race) => (stored.get(race.contestId) ?? []).map(({ at }) => ({ at, finals: false })));
    return [office, unreadStretches(seen)];
  }));
  const unnamed = new Set(counties.filter(hasUnnamed).map((county) => county.contestId));
  const night: Night = { races: [], withoutResult: [], isMockData: false };
  for (const race of races) {
    const counts = stored.get(race.contestId);
    if (!counts) {
      night.withoutResult.push(race.code);
      continue;
    }
    const named = new Set(counts.flatMap((count) => count.candidacyIds));
    const candidates = race.candidates.filter((candidate) => named.has(candidate.candidacyId));
    if (unnamed.has(race.contestId) || counts.some(hasUnnamed)) candidates.push(UNNAMED);
    const lined = counts.map((count): NightCount => ({ at: count.at, snapshotId: count.snapshotId, votes: aligned(candidates, count) }));
    const changes = changesOnly(lined);
    const isTestData = race.isTestData || counts.some((count) => count.isTestData);
    night.isMockData ||= isTestData;
    night.races.push({
      race, candidates, counts: lined, changes, final: lined.at(-1)!, isTestData,
      gaps: raceGaps(stretches[race.office], lined.map((count) => count.at), countingFrom(race), changes.at(-1)!.at),
    });
  }
  return night;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function toContest({ race, candidates, final, gaps }: NightRace, points: number[][]): ReplayContest {
  return {
    code: race.code, contestId: race.contestId, office: race.office, state: race.state, district: race.district, kind: race.kind, pollsClose: race.polls?.last ?? null,
    candidates: candidates.map(({ id, name, party, partyLabel }) => ({ id, name, party, partyLabel })),
    points, final: { votes: final.votes, total: sum(final.votes), certified: race.certified, asOf: final.at }, gaps,
  };
}

/** What every answer about the count says about its numbers. */
function countNotes(races: NightRace[]): string[] {
  const of = (kind: Race['kind']) => races.filter(({ race }) => race.kind === kind).map(({ race }) => race.code);
  const stateTotals = races.filter(({ race }) => race.stateTotal).map(({ race }) => race.code);
  const provisional = races.filter(({ race }) => !race.certified).length;
  return [
    ...(provisional > 0 ? [`${plural(provisional, 'race is', 'races are')} not marked certified. Their final count is the newest one we hold, and it can still change.`] : []),
    ...(stateTotals.length > 0 ? [`${stateTotals.join(', ')}: the race total is the state’s certified count. County counts are still the feed’s, and may not add up to it.`] : []),
    ...(of('ranked-choice').length > 0 ? [`${of('ranked-choice').join(', ')}: first-choice votes only.`] : []),
    ...(of('runoff').length > 0 ? [`${of('runoff').join(', ')}: nobody won on Nov 3 and the top two went to a runoff, so the race has no winner here.`] : []),
  ];
}

const resultsSource = (races: NightRace[], note: string): SourceNote[] => {
  const source = races[0]?.race.source;
  return source ? [{ name: source.name, url: source.url, asOf: iso(Math.max(...races.map(({ final }) => final.at))), note }] : [];
};
const COUNT_SOURCE = 'Vote counts as we stored them on the night and since. Unofficial until certified.';
export const TEST_NOTE = 'TEST DATA: an invented rehearsal night. These are not election results.';

export type Answer<T> = V1Envelope<T>;
export const none = (reason: string): Answer<{ available: false; reason: string }> => envelope({ available: false as const, reason });
export const onlyThisNight = `We only recorded election night ${REPLAY_YEAR}.`;
const NOTHING_STORED = `We hold no counts from election night ${REPLAY_YEAR}.`;

/** True when any race has votes from the night itself, and not only today's result. */
const recorded = (night: Night) => night.races.some(({ changes }) => changes.some(({ at, votes }) => at >= NIGHT_START && at <= NIGHT_START + FIRST_NIGHT_SECONDS && sum(votes) > 0));

/** The stretch the replay covers. It ends at the last call, or at the last change in any count if that came later. */
function bounds(races: NightRace[]) {
  const lastChange = Math.max(...races.map(({ changes }) => changes.at(-1)!.at));
  const calls = races.flatMap(({ race }) => [...(standingCall(race) ? [standingCall(race)!] : []), ...race.advanced.filter((call) => call.retractedAt === null)].map((call) => call.at));
  const lastCall = calls.length > 0 ? Math.max(...calls) : lastChange;
  return { lastCall, lastChange, end: Math.max(lastCall, lastChange, NIGHT_START) };
}

export async function getReplay(db: PrismaClient, config: ReadConfig): Promise<Answer<ReplayData>> {
  const night = await loadNight(db, await loadRaces(db, REPLAY_YEAR, config), config);
  if (!recorded(night)) return none(NOTHING_STORED);
  const { lastCall, lastChange, end } = bounds(night.races);
  const frames = buildFrames(lastCall, lastChange);
  return envelope({
    available: true as const, year: REPLAY_YEAR,
    start: NIGHT_START, firstClose: Math.min(...night.races.map(({ race }) => countingFrom(race))), lastCall, end, frames,
    contests: night.races.map((item) => toContest(item, framePoints(item.changes, frames))),
    calls: night.races.flatMap(({ race }) => [...race.calls, ...race.advanced]).sort((a, b) => a.at - b.at || a.code.localeCompare(b.code)),
  }, {
    isMockData: night.isMockData,
    sources: resultsSource(night.races, COUNT_SOURCE),
    limitations: [
      ...(night.isMockData ? [TEST_NOTE] : []),
      'Each moment shows the newest count we had stored by then. Nothing is filled in between two counts.',
      'A gap is a stretch when the feed did not answer us while votes were being counted. What the count was during it is not known.',
      'A call is the source’s decision desk’s, never ours. Where the source gave no time, the time is when we first saw the call.',
      ...(lastChange > lastCall ? ['Some counts changed after the last call. The last moment shows them.'] : []),
      ...(night.withoutResult.length > 0 ? [`${plural(night.withoutResult.length, 'race has', 'races have')} no stored result and ${night.withoutResult.length === 1 ? 'is' : 'are'} left out: ${night.withoutResult.join(', ')}.`] : []),
      ...countNotes(night.races),
    ],
  });
}

/* ------------------------------------------------ Prices ------------------------------------------------ */

/** A day after the last call: prices go no further, and markets for later elections are never read. */
const pricesEnd = (races: Race[]) => Math.max(NIGHT_START, ...races.map((race) => standingCall(race)?.at ?? 0)) + PRICES_AFTER_CALL_SECONDS;

/** `[hour, Democratic price, Republican price]`. A party with two contracts in one race has no single price. */
function pricePoints(race: Race, prices: StoredPrice[]): PricePointValue[] {
  const until = (standingCall(race)?.at ?? Infinity) + PRICES_AFTER_CALL_SECONDS;
  const sideOf = new Map(prices.map((price) => [price.ticker, contractSide(price, race.candidates)?.party ?? null]));
  const only = (party: 'D' | 'R') => {
    const tickers = [...sideOf].filter(([, side]) => side === party).map(([ticker]) => ticker);
    return tickers.length === 1 ? tickers[0] : null;
  };
  const [democratic, republican] = [only('D'), only('R')];
  const hours = new Map<number, PricePointValue>();
  for (const { ticker, hour, price } of prices) {
    if (hour > until || (ticker !== democratic && ticker !== republican)) continue;
    const point = hours.get(hour) ?? [hour, null, null];
    point[ticker === democratic ? 1 : 2] = price;
    hours.set(hour, point);
  }
  return [...hours.values()].sort((a, b) => a[0] - b[0]);
}

const groupBy = <T>(rows: T[], key: (row: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
};

export const PRICE_SOURCE = { name: 'Kalshi', url: 'https://kalshi.com', note: 'Hourly market prices. Traded prices, not forecasts or results.' };

export async function getReplayPrices(db: PrismaClient, config: ReadConfig): Promise<Answer<ReplayPricesData>> {
  const races = await loadRaces(db, REPLAY_YEAR, config);
  const byRace = groupBy(await loadPrices(db, NIGHT_START, pricesEnd(races), config), (price) => price.code);
  const contests = races.map((race) => ({ race, points: pricePoints(race, byRace.get(race.code) ?? []) })).filter(({ points }) => points.length > 0);
  if (contests.length === 0) return none(`We hold no market prices from election night ${REPLAY_YEAR}.`);
  const all = races.flatMap((race) => byRace.get(race.code) ?? []);
  const lastTrades = all.filter((price) => !price.midpoint).length;
  const oneSided = contests.filter(({ points }) => points.every((point) => point[1] === null) || points.every((point) => point[2] === null)).length;
  const isMockData = all.some((price) => price.isTestData);
  return envelope({
    available: true as const, venue: 'Kalshi' as const,
    priceType: `Midpoint of the best bid and ask${lastTrades > 0 ? `, or the last trade when there was no two-sided quote (${plural(lastTrades, 'price', 'prices')} of ${all.length})` : ''}`,
    contests: contests.map(({ race, points }) => ({ code: race.code, points })),
  }, {
    isMockData,
    sources: [{ ...PRICE_SOURCE, asOf: iso(Math.max(...contests.map(({ points }) => points.at(-1)![0]))) }],
    limitations: [
      ...(isMockData ? [TEST_NOTE] : []),
      'One price an hour, the first we read in that hour. An hour with no stored price has no point.',
      'A race’s prices stop a day after it was called, or when its market closed.',
      ...(races.length > contests.length ? [`${plural(races.length - contests.length, 'race has', 'races have')} no Democratic or Republican price stored for the night.`] : []),
      ...(oneSided > 0 ? [`In ${plural(oneSided, 'race', 'races')} only one party’s contract had a price. The other side is left empty, not worked out from it.`] : []),
    ],
  });
}

/* ------------------------------------------------ One race ------------------------------------------------ */

/** A county's counts over a race, lined up with the race's candidates. */
interface CountySeries { fips: string; name: string; changes: CountAt[]; final: number[]; gaps: GapRange[] }

function countySeries(item: NightRace, rows: CountyCount[]): CountySeries[] {
  const order = new Map(item.counts.map((count, index) => [count.snapshotId, index]));
  return [...groupBy(rows, (row) => row.fips)].map(([fips, held]) => {
    const byCount = new Map(held.map((row) => [order.get(row.snapshotId), row]));
    const counts = item.counts.flatMap((count, index): CountAt[] => {
      const row = byCount.get(index);
      return row ? [{ at: count.at, votes: aligned(item.candidates, row) }] : [];
    });
    const changes = changesOnly(counts);
    return {
      fips, name: held[0].name, changes, final: counts.at(-1)!.votes,
      gaps: countyGaps(item.counts.map((count, index) => ({ at: count.at, held: byCount.has(index) || sum(count.votes) === 0 })), item.gaps, countingFrom(item.race), changes.at(-1)!.at),
    };
  }).sort((a, b) => a.fips.localeCompare(b.fips));
}

/** Null when there is no such race. */
export async function getReplayRace(db: PrismaClient, config: ReadConfig, code: string): Promise<Answer<ReplayRaceData> | null> {
  const races = await loadRaces(db, REPLAY_YEAR, config);
  if (races.length === 0) return none(NOTHING_STORED);
  const race = races.find((candidate) => candidate.code === code);
  if (!race) return null;
  const counties = await loadCounties(db, [race], config);
  const night = await loadNight(db, [race], config, counties);
  const [item] = night.races;
  if (!item) return none('This race has no stored result.');
  if (!recorded(night) && race.kind !== 'unopposed') return none(NOTHING_STORED);
  const prices = await loadPrices(db, NIGHT_START, pricesEnd(races), config, race);
  const isMockData = night.isMockData || prices.some((price) => price.isTestData);
  const points = pricePoints(race, prices);
  return envelope({
    available: true as const,
    contest: toContest(item, item.counts.map(({ at, votes }) => [at, at, ...votes])),
    calls: [...race.calls, ...race.advanced], prices: points,
    counties: countySeries(item, counties).map(({ fips, name, changes, final, gaps }) => ({
      fips, name, points: changes.map(({ at, votes }) => [at, at, ...votes]), final: { votes: final, total: sum(final) }, gaps,
    })),
  }, {
    isMockData,
    sources: [...resultsSource([item], COUNT_SOURCE), ...(points.length > 0 ? [{ ...PRICE_SOURCE, asOf: iso(points.at(-1)![0]) }] : [])],
    limitations: [
      ...(isMockData ? [TEST_NOTE] : []),
      'A count is stored only when a number changes, so two counts far apart are not a gap unless the race lists one.',
      ...(counties.length > 0 ? ['A county lists only the counts where its own votes changed. It has a gap while the race was read without its counties.'] : ['No county counts are stored for this race.']),
      ...(points.length === 0 ? ['No Democratic or Republican market price is stored for this race on the night.'] : []),
      ...countNotes([item]),
    ],
  });
}

/* ------------------------------------------- How the count came in ------------------------------------------- */

interface Place { place: string; name: string; state: string; polls: Race['polls']; series: Array<{ race: Race; candidates: RaceCandidate[]; changes: CountAt[]; final: number[]; gaps: GapRange[] }> }

function countRow({ place, name, state, polls, series }: Place): CountRow {
  const parties = (candidates: RaceCandidate[]) => candidates.map((candidate) => candidate.party);
  const each = series.map(({ candidates, changes }) => totals(changes, parties(candidates)));
  const points: TotalPoint[] = each.length === 1 ? each[0] : sumSeries(each);
  const gaps = mergeGaps(series.flatMap((item) => item.gaps));
  const finals = series.map(({ candidates, final }) => totals([{ at: 1, votes: final }], parties(candidates))[0] ?? [1, 0, 0, 0]);
  const final = { total: sum(finals.map((row) => row[1])), democratic: sum(finals.map((row) => row[2])), republican: sum(finals.map((row) => row[3])) };
  // A margin between two parties needs both on the ballot.
  const ran = new Set(series.flatMap(({ candidates }) => parties(candidates)));
  const margins = ran.has('D') && ran.has('R') ? marginShift(points, final, gaps) : { marginAt10: null, finalMargin: null, shift: null };
  return {
    place, name, state, finalTotal: final.total, certified: series.every(({ race }) => race.certified && !(place !== state && race.stateTotal)), pollsClose: polls?.last ?? null,
    p50: milestone(points, final.total, 0.5, gaps), p90: milestone(points, final.total, 0.9, gaps), p99: milestone(points, final.total, 0.99, gaps),
    ...margins, wentDown: each.some(wentDown), gaps, points,
  };
}

export async function getCount(db: PrismaClient, config: ReadConfig, office: OfficeCode, state: string | null): Promise<Answer<CountData>> {
  const all = await loadRaces(db, REPLAY_YEAR, config);
  if (all.length === 0) return none(NOTHING_STORED);
  const races = all.filter((race) => race.office === office && (!state || race.state === state));
  if (races.length === 0) return none(`${state ? stateNames[state] : 'No state'} had no ${office === 'senate' ? 'Senate' : 'House'} race in ${REPLAY_YEAR}.`);
  const counties = state ? await loadCounties(db, races, config) : [];
  const night = await loadNight(db, races, config, counties);
  if (!recorded(night) && !night.races.every(({ race }) => race.kind === 'unopposed')) return none(NOTHING_STORED);

  const places = new Map<string, Place>();
  const add = (place: string, name: string, race: Race, part: Omit<Place['series'][number], 'race'>) => {
    const row = places.get(place) ?? { place, name, state: race.state, polls: race.polls, series: [] };
    row.series.push({ race, ...part });
    places.set(place, row);
  };
  const byContest = groupBy(counties, (county) => county.contestId);
  for (const item of night.races) {
    const { race, candidates, changes, final, gaps } = item;
    if (!state) add(race.state, stateNames[race.state] ?? race.state, race, { candidates, changes, final: final.votes, gaps });
    else for (const county of countySeries(item, byContest.get(race.contestId) ?? [])) add(county.fips, county.name, race, { candidates, ...county });
  }
  const rows = [...places.values()].map(countRow).sort((a, b) => a.name.localeCompare(b.name) || a.place.localeCompare(b.place));
  if (rows.length === 0) return none(`We hold no county counts for ${stateNames[state!]}.`);
  const unlike = rows.filter((row) => row.finalMargin === null).length;
  return envelope({ available: true as const, office, state, rows }, {
    isMockData: night.isMockData,
    sources: resultsSource(night.races, COUNT_SOURCE),
    limitations: [
      ...(night.isMockData ? [TEST_NOTE] : []),
      'Shares are of the final count, never the feed’s own estimate of how much is in.',
      'A mark is passed at the first count from which the total stayed at or above it. Passed during a gap, it is a range.',
      ...(office === 'house' ? [`Each row adds up ${state ? 'the county’s part of every House race' : 'the state’s House races'}, including races where only one party ran.`] : []),
      ...(state ? ['County counts are missing for most races until mid-November, because only the closest races were read by county on the night.'] : []),
      ...(unlike > 0 ? [`${plural(unlike, 'row has', 'rows have')} no margin, because a Democrat and a Republican did not both run or no votes are stored.`] : []),
      ...countNotes(night.races),
    ],
  });
}

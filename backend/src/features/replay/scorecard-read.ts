/** GET /api/v1/scorecard/:year: each signal at the cut-off against how every race ended. */
import type { PrismaClient } from '@prisma/client';
import type { PrismaClient as PollsPrismaClient } from '@prisma-polls/client';
import { envelope } from '../../utils/v1-http.js';
import { computeAverage, AVERAGE_RULES, type AverageInputPoll, type PollAverage } from '../../services/polls/average.js';
import { VOTEHUB_HOMEPAGE_URL } from '../../services/polls/votehub-client.js';
import type { RaceScore, ScorecardData, SignalCode, SignalScore } from './contracts.js';
import { loadCounts, loadNewestPrices, loadRaces, racesWithMarkets, standingCall, type Race, type ReadConfig, type StoredCount, type StoredPrice } from './load.js';
import { marginOf, NIGHT_START } from './night.js';
import { iso, none, PRICE_SOURCE, REPLAY_YEAR, TEST_NOTE, type Answer } from './replay.js';
import { calibrate, misses, sameRaces, scoreMarket, scorePolls, summarize, type Person } from './scorecard.js';

/** The first polls closed then. A later cut-off would score prices that had already seen votes. */
export const DEFAULT_CUTOFF = NIGHT_START;
export const EARLIEST_CUTOFF = Date.UTC(2026, 9, 1, 4) / 1000;
/** A price older than this at the cut-off is not the market's view at the cut-off. */
const PRICE_MAX_AGE_HOURS = 6;
const SIGNALS: SignalCode[] = ['kalshi-price', 'poll-average'];
/** The source name the rehearsal's invented polls carry. The polls database has no test-data column. */
export const MOCK_POLLS_SOURCE = 'mock-rehearsal';

interface Outcome { winner: Person | null; shares: Map<string, number>; margin: number | null; certified: boolean; asOf: number }

/** Who won a race, and by how much: the round that decided it, then the certified leader, then the source's call. */
function outcomeOf(race: Race, count: StoredCount): Outcome {
  // A runoff is scored on the runoff. Ranked choice is scored on first choices, with the winner of the last round.
  const runoff = race.kind === 'runoff' && race.decidingRound.length > 0;
  const votes = new Map(runoff ? race.decidingRound.map((row) => [row.candidacyId, row.votes]) : count.candidacyIds.map((id, index) => [id, count.votes[index]]));
  const total = Math.max(runoff ? 0 : count.total, [...votes.values()].reduce((sum, value) => sum + value, 0));
  const [first, second] = [...votes].sort((a, b) => b[1] - a[1]);
  const certifiedLeader = race.certified && race.kind === 'normal' && second && first[1] > second[1] ? first[0] : null;
  const decided = race.decidingRound.find((row) => row.isWinner)?.candidacyId ?? certifiedLeader;
  const call = standingCall(race);
  const of = (party: 'D' | 'R') => race.candidates.filter((candidate) => candidate.party === party && votes.has(candidate.candidacyId)).map((candidate) => votes.get(candidate.candidacyId)!);
  const [democratic, republican] = [of('D'), of('R')].map((list) => (list.length > 0 ? list.reduce((sum, value) => sum + value, 0) : null));
  return {
    winner: race.candidates.find((candidate) => (decided ? candidate.candidacyId === decided : candidate.id === call?.candidateId)) ?? null,
    shares: new Map(race.candidates.flatMap((candidate) => (total > 0 && votes.has(candidate.candidacyId) ? [[candidate.id, (votes.get(candidate.candidacyId)! / total) * 100] as const] : []))),
    margin: democratic === null || republican === null ? null : marginOf(total, democratic, republican),
    // A runoff's result is entered from the state's certified count.
    certified: race.certified || runoff, asOf: count.at,
  };
}

/** The date in New York at a moment, YYYY-MM-DD. */
const easternDay = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at * 1000);

interface Polls { averages: Map<string, { average: PollAverage; newest: string }>; publishedKnown: boolean; isTestData: boolean; asOf: string | null }

/**
 * Each race's polling average as it stood at the cut-off, by the site's own rules: only polls that had ended, and
 * that we had already seen. Before our poll feed began we can't tell when a poll came out, so only its end date counts.
 */
async function loadPolls(db: PollsPrismaClient, races: Race[], cutoff: number, config: ReadConfig, source?: string): Promise<Polls> {
  const day = easternDay(cutoff);
  const where = { status: 'PUBLISHED' as const, raceCode: { in: races.map((race) => race.code) }, ...(source ? { source } : config.showTestData ? {} : { source: { not: MOCK_POLLS_SOURCE } }) };
  const first = await db.poll.aggregate({ where, _min: { firstSeenAt: true } });
  const publishedKnown = first._min.firstSeenAt !== null && first._min.firstSeenAt.getTime() <= cutoff * 1000;
  const rows = await db.poll.findMany({
    where: { ...where, endDate: { lte: new Date(`${day}T00:00:00Z`) }, ...(publishedKnown ? { firstSeenAt: { lte: new Date(cutoff * 1000) } } : {}) },
    orderBy: { endDate: 'desc' },
    select: {
      id: true, source: true, raceCode: true, pollster: true, endDate: true, sampleSize: true, population: true, isInternal: true,
      answers: { orderBy: { sortOrder: 'asc' }, select: { choice: true, pct: true, party: true, candidateFecId: true } },
    },
  });
  const byRace = new Map<string, AverageInputPoll[]>();
  for (const row of rows) {
    const poll = { ...row, endDate: row.endDate.toISOString().slice(0, 10), answers: row.answers.map((answer) => ({ ...answer, pct: answer.pct.toNumber() })) };
    byRace.set(row.raceCode!, [...(byRace.get(row.raceCode!) ?? []), poll]);
  }
  const averages = new Map([...byRace].map(([code, polls]) => {
    const average = computeAverage(polls, day);
    const used = polls.filter((poll) => average.pollIds.includes(poll.id)).map((poll) => poll.endDate);
    return [code, { average, newest: used.sort().at(-1) ?? day }];
  }));
  return {
    averages, publishedKnown, isTestData: rows.some((row) => row.source === MOCK_POLLS_SOURCE),
    asOf: rows[0]?.endDate.toISOString().slice(0, 10) ?? null,
  };
}

/** The races a signal was not scored on, most common reason first. */
type Reasons = Map<string, string[]>;
const listReasons = (reasons: Reasons): SignalScore['notScored'] => [...reasons]
  .map(([reason, codes]) => ({ reason, count: codes.length, codes })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

export interface ScorecardOptions {
  /** Epoch seconds, on the hour. */
  cutoff?: number;
  /** Read only this source's polls. Tests use their own. */
  pollsSource?: string;
}

export async function getScorecard(db: PrismaClient, pollsDb: PollsPrismaClient | null, config: ReadConfig, { cutoff = DEFAULT_CUTOFF, pollsSource }: ScorecardOptions = {}): Promise<Answer<ScorecardData>> {
  const races = await loadRaces(db, REPLAY_YEAR, config);
  const counts = await loadCounts(db, races, config, 'current');
  const outcomes = new Map(races.flatMap((race) => {
    const count = counts.get(race.contestId)?.at(-1);
    return count ? [[race.code, outcomeOf(race, count)] as const] : [];
  }));
  if (outcomes.size === 0) return none(`We hold no ${REPLAY_YEAR} results yet.`);
  const [prices, polls] = await Promise.all([
    loadNewestPrices(db, cutoff, PRICE_MAX_AGE_HOURS * 3600, config),
    pollsDb ? loadPolls(pollsDb, races, cutoff, config, pollsSource) : null,
  ]);
  const pricesOf = new Map<string, StoredPrice[]>();
  for (const price of prices) pricesOf.set(price.code, [...(pricesOf.get(price.code) ?? []), price]);
  const marketStored = await racesWithMarkets(db, races.filter((race) => !pricesOf.has(race.code)), cutoff, config);

  const reasons: Record<SignalCode, Reasons> = { 'kalshi-price': new Map(), 'poll-average': new Map() };
  const leaveOut = (id: SignalCode, reason: string, code: string) => reasons[id].set(reason, [...(reasons[id].get(reason) ?? []), code]);
  const scored: RaceScore[] = races.map((race) => {
    const outcome = outcomes.get(race.code);
    const winner = outcome?.winner ?? null;
    const row: RaceScore = {
      code: race.code, state: race.state, office: race.office, winner: winner?.party ?? null, winnerName: winner?.name ?? null,
      margin: outcome?.margin ?? null, certified: outcome?.certified ?? false, signals: [],
    };
    const unscorable = race.kind === 'unopposed' ? 'Unopposed, so there was nothing to predict'
      : !outcome || !winner ? (race.kind === 'runoff' ? 'Went to a runoff whose winner is not stored yet' : 'No winner yet')
        : null;
    if (unscorable || !outcome || !winner) {
      for (const id of SIGNALS) leaveOut(id, unscorable ?? 'No winner yet', race.code);
      return row;
    }
    const contracts = pricesOf.get(race.code) ?? [];
    const market = contracts.length > 0 ? scoreMarket(contracts, race.candidates, winner) : null;
    if (market) row.signals.push({ signal: 'kalshi-price', ...market, asOf: iso(Math.max(...contracts.map((price) => price.fetchedAt))) });
    else leaveOut('kalshi-price', contracts.length > 0 ? 'Its contracts could not be matched to the candidates'
      : marketStored.has(race.code) ? `No price in the ${PRICE_MAX_AGE_HOURS} hours before the cut-off` : 'No Kalshi market stored', race.code);

    const polled = polls?.averages.get(race.code);
    const poll = polled ? scorePolls(polled.average, race.candidates, winner, outcome.shares) : null;
    if (poll && polled) row.signals.push({ signal: 'poll-average', ...poll, asOf: polled.newest });
    else leaveOut('poll-average', !polls ? 'The polls database is not connected' : !polled ? 'No public polling'
      : polled.average.status === 'stale' ? `No independent poll ended in the ${AVERAGE_RULES.windowDays} days before the cut-off`
        : polled.average.status === 'too_few' ? 'Only one pollster, which is not an average' : 'The polled candidates could not be matched to the result', race.code);
    return row;
  });

  const mock = races.some((race) => race.isTestData) || [...counts.values()].some((list) => list.some((count) => count.isTestData)) || prices.some((price) => price.isTestData) || Boolean(polls?.isTestData);
  const signal = (id: SignalCode, label: string, type: SignalScore['type'], source: SignalScore['source']): SignalScore => {
    const covered = scored.filter((race) => race.signals.some((entry) => entry.signal === id));
    const certified = covered.filter((race) => race.certified).length;
    return { id, label, type, scored: covered.length, of: races.length, notScored: listReasons(reasons[id]), ...summarize(id, covered), provisional: covered.length - certified, certified, source };
  };
  const signals = [
    signal('kalshi-price', 'Kalshi market price', 'market price', { ...PRICE_SOURCE, asOf: prices.length > 0 ? iso(Math.max(...prices.map((price) => price.fetchedAt))) : null }),
    signal('poll-average', 'Polling average', 'poll average', { name: 'VoteHub', url: VOTEHUB_HOMEPAGE_URL, asOf: polls?.asOf ?? null, note: 'Polls from VoteHub (CC BY 4.0), averaged by us.' }),
  ];
  const bins = calibrate(scored);
  const oneContract = scored.filter((race) => race.signals.some((entry) => entry.signal === 'kalshi-price') && pricesOf.get(race.code)?.length === 1).length;
  const ties = scored.filter((race) => race.signals.some((entry) => entry.favours === null)).map((race) => race.code);
  const runoffCodes = scored.filter((race, index) => races[index].kind === 'runoff' && race.winner).map((race) => race.code);
  const rankedChoice = scored.filter((race, index) => races[index].kind === 'ranked-choice' && race.signals.length > 0).map((race) => race.code);
  const results = races[0].source;
  return envelope({
    available: true as const, year: REPLAY_YEAR, cutoff: iso(cutoff), signals,
    sameRaces: sameRaces(SIGNALS, scored), misses: misses(SIGNALS, scored),
    calibration: bins.length > 0 ? [{ signal: 'kalshi-price' as const, bins }] : [],
    races: scored,
  }, {
    isMockData: mock,
    sources: [{ name: results.name, url: results.url, asOf: iso(Math.max(...[...outcomes.values()].map((outcome) => outcome.asOf))), note: 'Final counts and race calls. Provisional until certified.' }, ...signals.map(({ source }) => source)],
    limitations: [
      ...(mock ? [TEST_NOTE] : []),
      `A market price is the newest one read in the ${PRICE_MAX_AGE_HOURS} hours before the cut-off. It is a price, not a forecast.`,
      'The Brier score is half the sum of (price − outcome)² over a race’s contracts. Lower is better. 0 is perfect, and an even two-way price always scores 0.25.',
      'A polling average is not a probability, so it has an average error in points and no Brier score.',
      ...(oneContract > 0 ? [`In ${oneContract} ${oneContract === 1 ? 'race' : 'races'} only one contract had a price. A contract pays yes or no, so 1 minus its price stands for the other side.`] : []),
      ...(ties.length > 0 ? [`A signal was level in ${ties.join(', ')}. A tie favours no one and does not count as right.`] : []),
      ...(runoffCodes.length > 0 ? [`${runoffCodes.join(', ')}: scored on the runoff, and the margin is the runoff’s.`] : []),
      ...(rankedChoice.length > 0 ? [`${rankedChoice.join(', ')}: ranked choice. Margins are of first choices.`] : []),
      ...(polls && !polls.publishedKnown && polls.averages.size > 0 ? ['This cut-off is before our poll feed began, so a poll counts by the day it ended, even if it came out later.'] : []),
    ],
  });
}

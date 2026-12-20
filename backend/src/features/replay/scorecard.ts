/**
 * How each signal is scored, with no database. Every rule treats the parties alike: swap D and R and nothing changes.
 * The reasons are in specs/002-replay-api/spec.md.
 */
import { partyFromTicker } from '../../services/kalshi/shared.js';
import { majorParty, matchName } from '../../utils/person-name.js';
import type { AverageCandidate, PollAverage } from '../../services/polls/average.js';
import type { PartyCode, RaceScore, RaceSignal, SignalCode, SignalScore } from './contracts.js';

export interface Person { id: string; name: string; party: PartyCode; fecId: string | null }

/** One signal on one race. `favours` is null when its two sides were level: a tie favours no one, and is not right. */
type Score = Pick<RaceSignal, 'value' | 'favours' | 'right' | 'error'>;

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/* ------------------------------------------------ Market prices ------------------------------------------------ */

export interface ContractPrice { ticker: string; outcome: string; price: number }

/** A person by name: the very same name first, since two people in a race can share a surname. */
const named = (name: string, people: Person[]) => people.find((person) => person.name.toLowerCase() === name.trim().toLowerCase()) ?? matchName(name, people);

/** Who a contract pays on: a party, or one candidate when it names one. Null when it fits nobody in the race. */
export function contractSide(contract: { ticker: string; outcome: string }, people: Person[]): { party: PartyCode; personId: string | null } | null {
  const whole = majorParty(contract.outcome);
  if (whole) return { party: whole, personId: null };
  const person = named(contract.outcome, people);
  if (person) return { party: person.party, personId: person.id };
  const party = partyFromTicker(contract.ticker) ?? (/\((D|R)\)/.exec(contract.outcome)?.[1] as 'D' | 'R' | undefined);
  if (party) return { party, personId: null };
  return /\bindependent\b/i.test(contract.outcome) ? { party: 'O', personId: null } : null;
}

/** The party a "No" on a party's only contract favours: the other major party when it ran, otherwise no party by name. */
function otherSide(party: PartyCode, people: Person[]): PartyCode {
  const other = party === 'D' ? 'R' : party === 'R' ? 'D' : null;
  return other && people.some((person) => person.party === other) ? other : 'O';
}

/**
 * One race's market prices against its winner: ½ Σ (price − outcome)², where the outcome is 1 for a contract that
 * paid and 0 for one that did not. Whatever the prices leave under 1 is a contract on "anyone else". With two
 * contracts that add to 1 this is (p − outcome)², and with one contract it is that contract's own (p − outcome)².
 *
 * Null when a contract cannot be tied to one side of the race: its price would be scored against the wrong person.
 */
export function scoreMarket(contracts: ContractPrice[], people: Person[], winner: Person): Score | null {
  const sides = contracts.map((contract) => contractSide(contract, people));
  if (sides.length === 0 || sides.some((side) => !side)) return null;
  if (new Set(sides.map((side) => side!.personId ?? side!.party)).size < sides.length) return null;
  const outcomes = sides.map((side, index) => ({
    price: contracts[index].price, party: side!.party, paid: side!.personId ? side!.personId === winner.id : side!.party === winner.party,
  }));
  const rest = Math.max(0, 1 - outcomes.reduce((sum, { price }) => sum + price, 0));
  const anyoneElse = !outcomes.some(({ paid }) => paid);
  const error = (outcomes.reduce((sum, { price, paid }) => sum + (price - Number(paid)) ** 2, 0) + (rest - Number(anyoneElse)) ** 2) / 2;

  // One contract is a yes-or-no question, so the rest is the price of "No". With more, the rest is only spread.
  if (outcomes.length === 1) {
    const other = otherSide(outcomes[0].party, people);
    outcomes.push({ price: rest, party: other, paid: anyoneElse && winner.party === other });
  }
  const top = Math.max(...outcomes.map(({ price }) => price));
  const leaders = outcomes.filter(({ price }) => top - price < 1e-9);
  const leader = leaders.length === 1 ? leaders[0] : null;
  return { value: round(top, 4), favours: leader?.party ?? null, right: leader?.paid ?? false, error: round(error, 4) };
}

/* ------------------------------------------------ Polling averages ------------------------------------------------ */

/** The person a polled name stands for: by FEC ID, then by name, then by party when that party ran one candidate. */
function polledPerson(candidate: AverageCandidate, people: Person[]): Person | null {
  const byId = candidate.candidateFecId ? people.find((person) => person.fecId === candidate.candidateFecId) : undefined;
  if (byId) return byId;
  const byName = named(candidate.name, people);
  if (byName) return byName;
  const party = majorParty(candidate.party);
  const sameParty = party ? people.filter((person) => person.party === party) : [];
  return sameParty.length === 1 ? sameParty[0] : null;
}

/**
 * A polling average against the result: did its leader win, and how far its lead was from the same two candidates'
 * final margin, in points of all votes. `shares` is each person's final share. Null when either of the average's top
 * two was not on the ballot.
 */
export function scorePolls(average: PollAverage, people: Person[], winner: Person, shares: ReadonlyMap<string, number>): Score | null {
  const [first, second] = average.candidates.slice(0, 2).map((candidate) => ({ person: polledPerson(candidate, people), pct: candidate.pct }));
  if (average.status !== 'average' || !first?.person || !second?.person || first.person.id === second.person.id) return null;
  const [a, b] = [shares.get(first.person.id), shares.get(second.person.id)];
  if (a === undefined || b === undefined) return null;
  const lead = round(first.pct - second.pct, 1);
  return { value: lead, favours: lead > 0 ? first.person.party : null, right: lead > 0 && first.person.id === winner.id, error: round(Math.abs(lead - (a - b)), 2) };
}

/* ------------------------------------------------ Summaries ------------------------------------------------ */

const scoreOf = (race: RaceScore, id: SignalCode) => race.signals.find((signal) => signal.signal === id);

/** A signal over some races: the Brier score for a price, the average error for a polling average. */
export function summarize(id: SignalCode, races: RaceScore[]): Pick<SignalScore, 'brier' | 'calledRight' | 'averageError'> {
  const scores = races.flatMap((race) => scoreOf(race, id) ?? []);
  const error = scores.length > 0 ? mean(scores.map((score) => score.error)) : null;
  return {
    brier: id === 'kalshi-price' && error !== null ? round(error, 4) : null,
    calledRight: { right: scores.filter((score) => score.right).length, of: scores.length },
    averageError: id === 'poll-average' && error !== null ? round(error, 2) : null,
  };
}

/** Every signal on only the races all of them cover, so none is helped by the easier races it alone has. */
export function sameRaces(ids: SignalCode[], races: RaceScore[]) {
  const shared = races.filter((race) => ids.every((id) => scoreOf(race, id)));
  return { races: shared.length, signals: ids.map((id) => ({ id, ...summarize(id, shared) })) };
}

/** Every race a signal leaned the wrong way on, most confident first, one signal after the other. */
export function misses(ids: SignalCode[], races: RaceScore[]) {
  return ids.flatMap((id) => races
    .flatMap((race) => {
      const score = scoreOf(race, id);
      if (!score?.favours || score.right || !race.winner) return [];
      return [{ code: race.code, signal: id, value: score.value, favoured: score.favours, winner: race.winner, margin: race.margin }];
    })
    .sort((a, b) => b.value - a.value || a.code.localeCompare(b.code)));
}

const BINS = 20;

/** How often favourites at each price won, in bins 5 points wide. Bins with no race are left out, and so are ties. */
export function calibrate(races: RaceScore[]) {
  const bins = new Map<number, RaceSignal[]>();
  for (const race of races) {
    const score = scoreOf(race, 'kalshi-price');
    if (!score?.favours) continue;
    const bin = Math.min(Math.floor(score.value * BINS + 1e-9), BINS - 1);
    bins.set(bin, [...(bins.get(bin) ?? []), score]);
  }
  return [...bins.entries()].sort(([a], [b]) => a - b).map(([bin, scores]) => ({
    from: bin / BINS, to: (bin + 1) / BINS, races: scores.length,
    meanPrice: round(mean(scores.map((score) => score.value)), 4), wonShare: round(mean(scores.map((score) => Number(score.right))), 4),
  }));
}

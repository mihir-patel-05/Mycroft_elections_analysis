import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeAverage, type AverageInputPoll } from '../../services/polls/average.js';
import type { RaceScore, RaceSignal } from './contracts.js';
import { calibrate, contractSide, misses, sameRaces, scoreMarket, scorePolls, summarize, type Person } from './scorecard.js';

const dem: Person = { id: 'dem', name: 'Ann Alder', party: 'D', fecId: 'S1' };
const rep: Person = { id: 'rep', name: 'Bo Birch', party: 'R', fecId: 'S2' };
const ind: Person = { id: 'ind', name: 'Cy Cedar', party: 'O', fecId: null };
const contract = (side: string, price: number, outcome = side === 'D' ? 'Democratic Party' : side === 'R' ? 'Republican Party' : side) => ({ ticker: `KXRACE-26-${side}`, outcome, price });

test('two prices that add to 1 give the usual Brier score', () => {
  assert.deepEqual(scoreMarket([contract('D', 0.7), contract('R', 0.3)], [dem, rep], dem), { value: 0.7, favours: 'D', right: true, error: 0.09 });
  assert.deepEqual(scoreMarket([contract('D', 0.7), contract('R', 0.3)], [dem, rep], rep), { value: 0.7, favours: 'D', right: false, error: 0.49 });
});

test('swapping the parties changes no score', () => {
  for (const [d, r] of [[0.7, 0.3], [0.45, 0.52], [0.97, 0.02], [0.5, 0.5]]) {
    const one = scoreMarket([contract('D', d), contract('R', r)], [dem, rep], dem)!;
    const other = scoreMarket([contract('R', d), contract('D', r)], [dem, rep], rep)!;
    assert.equal(one.error, other.error);
    assert.equal(one.right, other.right);
    assert.equal(one.value, other.value);
    assert.equal(one.favours === 'D', other.favours === 'R');
  }
});

test('an even price favours no one and is not right, whoever won', () => {
  for (const winner of [dem, rep]) {
    assert.deepEqual(scoreMarket([contract('D', 0.5), contract('R', 0.5)], [dem, rep], winner), { value: 0.5, favours: null, right: false, error: 0.25 });
  }
});

test('one contract is scored as its own yes or no', () => {
  assert.deepEqual(scoreMarket([contract('R', 0.8)], [dem, rep], rep), { value: 0.8, favours: 'R', right: true, error: 0.04 });
  // Under 50¢ it favours the other side.
  assert.deepEqual(scoreMarket([contract('R', 0.2)], [dem, rep], dem), { value: 0.8, favours: 'D', right: true, error: 0.04 });
});

test('an independent winner scores the prices that did not name them', () => {
  const people = [dem, rep, ind];
  const unpriced = scoreMarket([contract('D', 0.1), contract('R', 0.6)], people, ind)!;
  // ½ (0.1² + 0.6² + (0.3 − 1)²): the 0.3 left over was on anyone else.
  assert.deepEqual(unpriced, { value: 0.6, favours: 'R', right: false, error: 0.43 });
  const priced = scoreMarket([contract('R', 0.6), contract('CED', 0.4, 'Cy Cedar')], people, ind)!;
  assert.deepEqual(priced, { value: 0.6, favours: 'R', right: false, error: 0.36 });
});

test('two candidates of one party are scored by name', () => {
  const other: Person = { id: 'dem2', name: 'Dee Dogwood', party: 'D', fecId: null };
  const prices = [contract('ALD', 0.8, 'Ann Alder'), contract('DOG', 0.2, 'Dee Dogwood')];
  assert.deepEqual(scoreMarket(prices, [dem, other], other), { value: 0.8, favours: 'D', right: false, error: 0.64 });
});

test('two people with one surname are told apart by the full name', () => {
  const namesake: Person = { id: 'rep2', name: 'Bo B. Birch', party: 'R', fecId: null };
  assert.deepEqual(contractSide({ ticker: 'KXRACE-26-BIR', outcome: 'Bo Birch' }, [dem, rep, namesake]), { party: 'R', personId: 'rep' });
  assert.equal(contractSide({ ticker: 'KXRACE-26-BIR', outcome: 'Birch' }, [dem, rep, namesake]), null);
});

test('a contract that fits nobody in the race leaves it unscored', () => {
  assert.equal(contractSide({ ticker: 'KXRACE-26-ZED', outcome: 'Zed Zelkova' }, [dem, rep]), null);
  assert.equal(scoreMarket([contract('D', 0.6), contract('ZED', 0.4, 'Zed Zelkova')], [dem, rep], dem), null);
  assert.equal(scoreMarket([contract('D', 0.6), contract('D', 0.3)], [dem, rep], dem), null, 'two prices for one side');
  assert.equal(scoreMarket([], [dem, rep], dem), null);
});

const poll = (id: string, pollster: string, a: number, b: number, endDate = '2026-10-30'): AverageInputPoll => ({
  id, pollster, endDate, sampleSize: 800, population: 'LV', isInternal: false,
  answers: [{ choice: 'Alder', pct: a, party: 'DEM', candidateFecId: 'S1' }, { choice: 'Birch', pct: b, party: 'REP', candidateFecId: 'S2' }],
});
const shares = new Map([['dem', 52], ['rep', 47]]);

test('an average is scored on its lead against the same two candidates’ result', () => {
  const average = computeAverage([poll('1', 'One', 48, 45), poll('2', 'Two', 48, 45)], '2026-11-03');
  assert.deepEqual(scorePolls(average, [dem, rep], dem, shares), { value: 3, favours: 'D', right: true, error: 2 });
  assert.deepEqual(scorePolls(average, [dem, rep], rep, new Map([['dem', 47], ['rep', 52]])), { value: 3, favours: 'D', right: false, error: 8 });
});

test('a tied average favours no one, and one pollster is not an average', () => {
  const tied = computeAverage([poll('1', 'One', 46, 46), poll('2', 'Two', 46, 46)], '2026-11-03');
  assert.deepEqual(scorePolls(tied, [dem, rep], dem, shares), { value: 0, favours: null, right: false, error: 5 });
  assert.equal(scorePolls(computeAverage([poll('1', 'One', 48, 45)], '2026-11-03'), [dem, rep], dem, shares), null);
  assert.equal(scorePolls(computeAverage([poll('1', 'One', 48, 45), poll('2', 'Two', 48, 45)], '2026-11-03'), [rep, ind], rep, shares), null, 'a polled candidate who was not on the ballot');
});

const price = (value: number, right: boolean, error: number, favours: RaceSignal['favours'] = 'D'): RaceSignal => ({ signal: 'kalshi-price', value, favours, asOf: 'x', right, error });
const average = (value: number, right: boolean, error: number, favours: RaceSignal['favours'] = 'R'): RaceSignal => ({ signal: 'poll-average', value, favours, asOf: 'x', right, error });
const race = (code: string, ...signals: RaceSignal[]): RaceScore => ({ code, state: code.slice(0, 2), office: 'house', winner: 'D', winnerName: 'Ann Alder', margin: 5, certified: true, signals });
const races = [
  race('AA-01', price(0.9, true, 0.01), average(4, false, 9)),
  race('AA-02', price(0.92, false, 0.8464, 'R')),
  race('AA-03', price(0.5, false, 0.25, null), average(2, true, 3, 'D')),
  race('AA-04', price(1, true, 0)),
  race('AA-05'),
];

test('a race with no price at the cut-off is not scored, and is counted', () => {
  assert.deepEqual(summarize('kalshi-price', races), { brier: 0.2766, calledRight: { right: 2, of: 4 }, averageError: null });
  assert.deepEqual(summarize('poll-average', races), { brier: null, calledRight: { right: 1, of: 2 }, averageError: 6 });
  assert.deepEqual(summarize('poll-average', []), { brier: null, calledRight: { right: 0, of: 0 }, averageError: null }, 'nothing scored is not a score of 0');
});

test('the same-races comparison uses only races both signals cover', () => {
  assert.deepEqual(sameRaces(['kalshi-price', 'poll-average'], races), {
    races: 2,
    signals: [
      { id: 'kalshi-price', brier: 0.13, calledRight: { right: 1, of: 2 }, averageError: null },
      { id: 'poll-average', brier: null, calledRight: { right: 1, of: 2 }, averageError: 6 },
    ],
  });
});

test('misses are the races a signal leaned the wrong way on, and a tie leaned no way', () => {
  assert.deepEqual(misses(['kalshi-price', 'poll-average'], races).map(({ code, signal, value }) => [code, signal, value]), [['AA-02', 'kalshi-price', 0.92], ['AA-01', 'poll-average', 4]]);
});

test('calibration puts each favourite in a bin 5 points wide', () => {
  assert.deepEqual(calibrate(races), [
    { from: 0.9, to: 0.95, races: 2, meanPrice: 0.91, wonShare: 0.5 },
    { from: 0.95, to: 1, races: 1, meanPrice: 1, wonShare: 1 },
  ]);
  assert.equal(calibrate([race('AA-06', price(0.55, true, 0.2))])[0].from, 0.55);
});

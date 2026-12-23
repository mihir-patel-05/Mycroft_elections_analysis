import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FinalStatusSchema } from './contracts.js';
import { currentEvent, deriveFinalStatus, electedOnVotes, type FinalStatusInput, type RecordedEvent } from './final-status.js';

const now = new Date('2026-11-12T20:00:00Z');
const base: FinalStatusInput = {
  now, stateCode: 'WV', lastChangedAt: new Date('2026-11-09T15:00:00Z'), latestEvent: null, deadline: null,
  ballotCandidates: 2, hasWinnerCall: true, hasAdvancedCall: false,
};
const derive = (input: Partial<FinalStatusInput>) => FinalStatusSchema.parse(deriveFinalStatus({ ...base, ...input }));

test('totals unchanged for 72 hours read "no change since"; a recent change reads "still counting"', () => {
  const stable = derive({});
  assert.equal(stable.status, 'STABLE');
  assert.equal(stable.label, 'Unofficial · no change since Nov 9');
  const counting = derive({ lastChangedAt: new Date('2026-11-11T03:00:00Z') });
  assert.equal(counting.status, 'COUNTING');
  // 03:00 UTC on Nov 11 is the evening of Nov 10 in Eastern time.
  assert.equal(counting.label, 'Unofficial · still counting · last change Nov 10');
  assert.equal(derive({ lastChangedAt: new Date(now.getTime() - 72 * 3_600_000) }).status, 'STABLE');
});

test('a recorded certification, recount or contest comes first, with its source', () => {
  const certified = derive({
    latestEvent: { type: 'CERTIFIED', certification: 'CERTIFIED', effectiveAt: new Date('2026-12-04T17:00:00Z'), sourceUrl: 'https://sos.wv.gov/results', notes: null },
    ballotCandidates: 1,
  });
  assert.equal(certified.status, 'CERTIFIED');
  assert.equal(certified.label, 'Certified Dec 4');
  assert.equal(certified.sourceUrl, 'https://sos.wv.gov/results');
  const recount = derive({ latestEvent: { type: 'RECOUNT_STARTED', certification: 'RECOUNT', effectiveAt: new Date('2026-11-20T15:00:00Z'), sourceUrl: 'https://www.sos.state.mn.us/', notes: ' Automatic: margin under 0.25% ' } });
  assert.equal(recount.status, 'RECOUNT');
  assert.equal(recount.notes, 'Automatic: margin under 0.25%');
  assert.equal(derive({ latestEvent: { type: 'CONTESTED', certification: 'CONTESTED', effectiveAt: now, sourceUrl: 'https://example.gov/', notes: null } }).status, 'CONTESTED');
  // A recount completed and certified again is certified.
  assert.equal(derive({ latestEvent: { type: 'RECOUNT_COMPLETED', certification: 'CERTIFIED', effectiveAt: now, sourceUrl: 'https://example.gov/', notes: null } }).status, 'CERTIFIED');
  // An event that settles nothing (canvass started) leaves the count-based status.
  assert.equal(derive({ latestEvent: { type: 'CANVASS_STARTED', certification: 'CANVASSING', effectiveAt: now, sourceUrl: 'https://example.gov/', notes: null } }).status, 'STABLE');
});

test('unopposed, runoff and ranked-choice races get their own words, never a share or a zero', () => {
  assert.equal(derive({ ballotCandidates: 1 }).label, 'Unopposed');
  assert.equal(derive({ stateCode: 'LA', hasWinnerCall: false, hasAdvancedCall: true }).status, 'RUNOFF');
  const firstChoice = derive({ stateCode: 'AK', hasWinnerCall: false });
  assert.equal(firstChoice.status, 'RANKED_CHOICE');
  assert.equal(firstChoice.label, 'First-choice votes · ranked-choice count by the state');
  // A Maine race won outright on first choices is an ordinary race.
  assert.equal(derive({ stateCode: 'ME', hasWinnerCall: true }).status, 'STABLE');
  const round = { round: 3, sourceUrl: 'https://www.elections.alaska.gov/', results: [{ candidateId: 'p1', candidacyId: 'c1', votes: 150_000, isWinner: true }] };
  const final = derive({ stateCode: 'AK', hasWinnerCall: true, rankedChoiceFinalRound: round });
  assert.equal(final.label, 'Ranked-choice final round · unofficial');
  assert.deepEqual(final.rankedChoiceFinalRound, round);
});

test('the certification deadline is passed through with its source', () => {
  const status = derive({ deadline: { deadline: new Date('2026-12-01T00:00:00Z'), sourceUrl: 'https://www.ncsl.org/' } });
  assert.equal(status.certificationDeadline, '2026-12-01');
  assert.equal(status.certificationDeadlineSourceUrl, 'https://www.ncsl.org/');
});

test('a certified race says what is still open: a runoff, a ranked-choice round, or that nothing was counted', () => {
  const latestEvent = { type: 'CERTIFIED', certification: 'CERTIFIED', effectiveAt: new Date('2026-11-17T17:00:00Z'), sourceUrl: 'https://example.gov/', notes: null } as const;
  assert.equal(derive({ latestEvent, hasWinnerCall: false, hasAdvancedCall: true }).label, 'First round certified Nov 17 · a runoff decides the seat');
  const runoff = { sourceUrl: 'https://example.gov/', results: [{ candidateId: 'p1', candidacyId: 'c1', votes: 51, isWinner: true }] };
  assert.equal(derive({ latestEvent, hasWinnerCall: false, hasAdvancedCall: true, runoff }).label, 'Certified Nov 17 · decided in a runoff');
  assert.equal(derive({ latestEvent, stateCode: 'AK', hasWinnerCall: false }).label, 'Certified Nov 17 · ranked-choice final round not recorded yet');
  // Florida counts no votes for an unopposed candidate: the status stays "Unopposed", so no screen shows 0 votes.
  const unopposed = derive({ latestEvent, ballotCandidates: 1, uncounted: true });
  assert.deepEqual([unopposed.status, unopposed.label, unopposed.sourceUrl], ['UNOPPOSED', 'Unopposed · certified Nov 17', 'https://example.gov/']);
});

test('the standing event is the latest by date, skipping entries that were undone', () => {
  const event = (id: string, date: string, entered: string, undoes?: string): RecordedEvent => ({
    type: 'CERTIFIED', certification: undoes ? 'UNOFFICIAL' : 'CERTIFIED', effectiveAt: new Date(date), createdAt: new Date(entered), sourceUrl: 'https://example.gov/', notes: null,
    ingestionRun: { id, metadata: undoes ? { undoes } : {} },
  });
  const first = event('a', '2026-12-04', '2026-12-05');
  assert.equal(currentEvent([first]), first);
  // A recount from before the certification, entered afterwards, is history.
  assert.equal(currentEvent([event('b', '2026-11-20', '2026-12-06'), first]), first);
  const undo = event('c', '2026-12-07', '2026-12-07', 'a');
  assert.equal(currentEvent([first, undo]), null);
  // Entered again with an earlier date.
  const again = event('d', '2026-12-02', '2026-12-08');
  assert.equal(currentEvent([undo, again, first]), again);
});

test('votes alone elect only a clear leader, and nobody in a ranked-choice, runoff or no-majority race', () => {
  const race = (input: Partial<Parameters<typeof electedOnVotes>[0]> = {}) => electedOnVotes({
    stateCode: 'NC', hasAdvancedCall: false, hasFinalRound: false, totalVotes: 1000, votes: [{ name: 'Ann Lee', votes: 480 }, { name: 'José Díaz', votes: 490 }], ...input,
  });
  assert.equal(race(), 'jose diaz');
  assert.equal(race({ votes: [{ name: 'Ann Lee', votes: 490 }, { name: 'José Díaz', votes: 490 }] }), null, 'a tie');
  assert.equal(race({ votes: [{ name: 'Ann Lee', votes: 0 }] }), null, 'no votes');
  // New York and Connecticut list one candidate once per party line.
  assert.equal(race({ votes: [{ name: 'Ann Lee', votes: 400 }, { name: 'José Díaz', votes: 450 }, { name: 'Ann Lee', votes: 100 }] }), 'ann lee');
  assert.equal(race({ stateCode: 'ME' }), null);
  assert.equal(race({ stateCode: 'AK' }), null);
  assert.equal(race({ hasAdvancedCall: true }), null);
  assert.equal(race({ hasFinalRound: true }), null);
  assert.equal(race({ stateCode: 'GA' }), null, 'Georgia asks for more than half');
  assert.equal(race({ stateCode: 'GA', totalVotes: 980 }), null, 'exactly half');
  assert.equal(race({ stateCode: 'GA', totalVotes: 970 }), 'jose diaz');
});

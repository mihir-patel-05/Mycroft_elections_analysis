import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import {
  buildFrames, changesOnly, countyGaps, framePoints, marginShift, mergeGaps, milestone, NIGHT_START, raceGaps, sumSeries, totals, unreadStretches, wentDown,
  type FeedRead, type TotalPoint,
} from './night.js';
import { POLL_CLOSINGS } from './poll-closings.js';

const MINUTE = 60;
const HOUR = 3600;
/** Minutes after 6:00 PM ET on Nov 3. */
const t = (minutes: number) => NIGHT_START + minutes * MINUTE;
const read = (minutes: number, finals = false): FeedRead => ({ at: t(minutes), finals });

test('frames are 5 minutes apart overnight, then 30, then hourly, and end on the last call', () => {
  const lastCall = t(0) + 5 * 24 * HOUR + 17;
  const frames = buildFrames(lastCall, t(60));
  const steps = new Set(frames.slice(1).map((at, index) => at - frames[index]));
  assert.equal(frames[0], NIGHT_START);
  assert.equal(frames[1] - frames[0], 5 * MINUTE);
  assert.equal(frames[12 * 12 + 1] - frames[12 * 12], 30 * MINUTE, 'from 6 AM ET');
  assert.equal(frames.at(-1), lastCall);
  assert.deepEqual([...steps].filter((step) => step % 300 === 0).sort((a, b) => a - b), [300, 1800, 3600]);
  assert.equal(frames.length, 144 + 96 + (5 * 24 - 60) + 2);
});

test('a count that changed after the last call adds one more frame', () => {
  assert.deepEqual(buildFrames(t(10), t(500)).slice(-2), [t(10), t(500)]);
  assert.deepEqual(buildFrames(t(10), t(8)), [t(0), t(5), t(10)]);
});

test('a frame shows the newest snapshot at or before its time', () => {
  const frames = buildFrames(t(30), t(0));
  const counts = [{ at: t(-30), votes: [0, 0] }, { at: t(6), votes: [10, 5] }, { at: t(8), votes: [12, 6] }, { at: t(15), votes: [20, 30] }, { at: t(15) + 1, votes: [21, 30] }];
  assert.deepEqual(framePoints(counts, frames), [
    [0, t(-30), 0, 0],
    [2, t(8), 12, 6],
    // The 6:15 count is exactly on its frame, and the one a second later waits for the next.
    [3, t(15), 20, 30],
    [4, t(15) + 1, 21, 30],
  ]);
});

test('a race with no count yet has no point, not a zero', () => {
  assert.deepEqual(framePoints([{ at: t(12), votes: [7] }], buildFrames(t(20), t(0))), [[3, t(12), 7]]);
});

test('the same count stored again keeps the time it was first seen', () => {
  const counts = [{ at: 1, votes: [1, 2] }, { at: 2, votes: [1, 2] }, { at: 3, votes: [1, 3] }, { at: 4, votes: [1, 2] }];
  assert.deepEqual(changesOnly(counts).map(({ at }) => at), [1, 3, 4]);
});

test('a quiet stretch is not a gap, and an unread one is', () => {
  // Read every minute, except from 8:00 to 8:40 PM.
  const reads = [...Array.from({ length: 121 }, (_, minute) => read(minute)), ...Array.from({ length: 80 }, (_, minute) => read(160 + minute))];
  const stretches = unreadStretches(reads);
  assert.deepEqual(raceGaps(stretches, [t(70)], t(60), t(230)), [[t(120), t(160)]]);
  assert.deepEqual(raceGaps(stretches, [t(70)], t(60), t(110)), [], 'the count was already over');
  assert.deepEqual(raceGaps(stretches, [t(70)], t(130), t(230)), [[t(130), t(160)]], 'starts when the polls close');
  assert.deepEqual(raceGaps(stretches, [t(70), t(145)], t(60), t(230)), [[t(120), t(145)], [t(145), t(160)]], 'a stored count splits it');
});

test('a gap is two replay steps on the night, and two missed passes once reads were 6 hours apart', () => {
  assert.equal(unreadStretches([read(0), read(10)]).length, 1, 'only the stretch before the first read');
  assert.equal(unreadStretches([read(0), read(11)]).length, 2);
  const november = 20 * 24 * 60;
  assert.equal(unreadStretches([read(november, true), read(november + 12 * 60, true)]).length, 1);
  assert.equal(unreadStretches([read(november, true), read(november + 14 * 60, true)]).length, 2);
});

test('a county has a gap while its race was read without it', () => {
  const counts = [{ at: t(60), held: false }, { at: t(90), held: true }, { at: t(120), held: false }, { at: t(180), held: true }, { at: t(200), held: true }];
  assert.deepEqual(countyGaps(counts, [], t(0), t(200)), [[t(60), t(90)], [t(120), t(180)]]);
  assert.deepEqual(countyGaps(counts, [[t(170), t(190)]], t(0), t(200)), [[t(60), t(90)], [t(120), t(190)]]);
  assert.deepEqual(mergeGaps([[5, 6], [1, 3], [2, 4]]), [[1, 4], [5, 6]]);
});

const steady: TotalPoint[] = [[t(0), 100, 60, 40], [t(10), 500, 280, 220], [t(20), 900, 450, 450], [t(30), 1000, 490, 510]];

test('milestones are shares of the final count', () => {
  assert.deepEqual(milestone(steady, 1000, 0.5, []), { at: t(10) });
  assert.deepEqual(milestone(steady, 1000, 0.9, []), { at: t(20) });
  assert.deepEqual(milestone(steady, 1000, 0.99, []), { at: t(30) });
  assert.equal(milestone([], 0, 0.5, []), null);
  assert.equal(milestone(steady, 4000, 0.5, []), null, 'never reached');
});

test('a mark passed while nobody was reading is a range', () => {
  assert.deepEqual(milestone(steady, 1000, 0.5, [[t(2), t(10) - 5]]), { from: t(2), to: t(10) });
  assert.deepEqual(milestone(steady, 1000, 0.9, [[t(2), t(10)]]), { at: t(20) }, 'a gap before the last count does not touch it');
});

test('a spike that was taken back does not count as passing the mark', () => {
  const spike: TotalPoint[] = [[t(0), 100, 50, 50], [t(5), 950, 900, 50], [t(6), 120, 60, 60], [t(30), 1000, 500, 500]];
  assert.deepEqual(milestone(spike, 1000, 0.9, []), { at: t(30) });
  assert.equal(wentDown(spike), true);
  assert.equal(wentDown(steady), false);
});

test('the shift is the final margin less the margin at a tenth of the count', () => {
  const final = { total: 1000, democratic: 490, republican: 510 };
  assert.deepEqual(marginShift(steady, final, []), { marginAt10: 20, finalMargin: -2, shift: -22 });
  const swapped = marginShift(steady.map(([at, total, d, r]) => [at, total, r, d]), { total: 1000, democratic: 510, republican: 490 }, []);
  assert.deepEqual(swapped, { marginAt10: -20, finalMargin: 2, shift: 22 });
  assert.deepEqual(marginShift(steady, final, [[t(-20), t(0)]]), { marginAt10: null, finalMargin: -2, shift: null }, 'passed in a gap');
});

test('totals count every vote, and start at the first one', () => {
  const counts = [{ at: 1, votes: [0, 0, 0] }, { at: 2, votes: [5, 3, 2] }];
  assert.deepEqual(totals(counts, ['D', 'R', 'O']), [[2, 10, 5, 3]]);
  assert.deepEqual(totals([{ at: 1, votes: [0] }], ['D']), []);
});

test('a state adds up the newest count of each of its races', () => {
  const summed = sumSeries([[[1, 10, 6, 4], [5, 20, 12, 8]], [[3, 7, 0, 7], [5, 8, 0, 8]]]);
  assert.deepEqual(summed, [[1, 10, 6, 4], [3, 17, 6, 11], [5, 28, 12, 16]]);
});

test('poll closing times agree with the web app’s', async () => {
  // The file can move inside the web app, so it is found by name.
  const root = fileURLToPath(new URL('../../../../CODE/src/features/', import.meta.url));
  const file = readdirSync(root, { recursive: true, encoding: 'utf8' }).find((path) => path.endsWith('pollClosings.ts'));
  assert.ok(file, 'the web app has a pollClosings.ts');
  const web = (await import(pathToFileURL(root + file).href)) as { POLL_CLOSINGS: Array<{ state: string; close: number; last?: number }> };
  const theirs = Object.fromEntries(web.POLL_CLOSINGS.map(({ state, close, last }) => [state, { first: close / 1000, last: (last ?? close) / 1000 }]));
  assert.deepEqual(Object.fromEntries(POLL_CLOSINGS), theirs);
  assert.equal(POLL_CLOSINGS.size, 51);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkScoreMoves, parseCrosswalk, parseGovtrackScores } from './ideology.service.js';

const legislators = (count: number) => Array.from({ length: count }, (_, i) => `- id:\n    govtrack: ${400000 + i}\n    fec:\n      - H0XX${i}\n      - S0XX${i}`).join('\n');
const chamber = (count: number, extra: string[] = []) => ['ID, ideology, leadership', ...Array.from({ length: count }, (_, i) => `${400000 + i}, ${i / count}, 0.4`), ...extra].join('\n');

test('the crosswalk maps every FEC ID, and a cut-off list is refused', () => {
  const map = parseCrosswalk(legislators(530));
  assert.equal(map.size, 1060);
  assert.equal(map.get('S0XX7'), 400007);
  assert.throws(() => parseCrosswalk(legislators(120)), /has 120 members .* nothing written/);
  assert.throws(() => parseCrosswalk('404: Not Found'), /expected a list/);
});

test('scores outside 0 to 1 are left out, and too few rows stop the run', () => {
  const scores = parseGovtrackScores(chamber(430, ['1, 7.5, 0.2', '2, -0.1, 0.2']), 119, 'house');
  assert.equal(scores.length, 432);
  assert.deepEqual(scores.filter((score) => score.govtrackId < 10).map((score) => score.ideology), [undefined, undefined]);
  assert.throws(() => parseGovtrackScores(chamber(40), 119, 'house'), /40 usable rows, fewer than 300/);
  assert.throws(() => parseGovtrackScores(chamber(100).replaceAll('ideology', 'renamed'), 119, 'senate'), /0 usable rows/);
});

test('a run that would move many scores a long way is refused; a few moves or new members are not', () => {
  const stored = new Map(Array.from({ length: 50 }, (_, i) => [`H${i}`, i] as const));
  const shifted = (count: number) => new Map([...stored].map(([id, score], i) => [id, i < count ? score + 40 : score + 1] as const));
  assert.throws(() => checkScoreMoves(stored, shifted(20)), /20 of 50 stored ideology scores/);
  assert.doesNotThrow(() => checkScoreMoves(stored, shifted(9)));
  assert.doesNotThrow(() => checkScoreMoves(new Map(), shifted(50)));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { env } from '../config/env.js';
import { checkScoreMoves, fetchFecToGovtrackCrosswalk, fetchGovtrackAnalysis, parseCrosswalk, parseGovtrackScores } from './ideology.service.js';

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

test('the log names the host each file comes from, never the login or key in its address', async (t) => {
  const { IDEOLOGY_LEGISLATORS_URL, IDEOLOGY_GOVTRACK_BASE_URL } = env;
  const lines: string[] = [];
  t.mock.method(console, 'log', (...parts: unknown[]) => { lines.push(parts.join(' ')); });
  t.mock.method(globalThis, 'fetch', async (address: string) => new Response(String(address).includes('/list.yaml') ? legislators(530) : chamber(430)));
  env.IDEOLOGY_LEGISLATORS_URL = 'https://made-up-user:made-up-login@files.example/list.yaml?sig=made-up-sig';
  env.IDEOLOGY_GOVTRACK_BASE_URL = 'https://made-up-user:made-up-login@scores.example/made-up-folder';
  try {
    assert.equal((await fetchFecToGovtrackCrosswalk()).size, 1060);
    assert.equal((await fetchGovtrackAnalysis(119)).size, 430);
  } finally {
    Object.assign(env, { IDEOLOGY_LEGISLATORS_URL, IDEOLOGY_GOVTRACK_BASE_URL });
  }
  assert.ok(lines.some((line) => line.endsWith('crosswalk from files.example')), lines.join('\n'));
  assert.ok(lines.some((line) => line.includes('house ideology analysis for Congress 119 from scores.example')));
  assert.ok(!lines.join('\n').includes('made-up'), lines.join('\n'));
});

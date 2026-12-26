/**
 * Writes average-v1.json: made-up polls and what `computeAverage` in average.ts says about them, for test_polls.py.
 * Run it again when average.ts changes:
 *   cd backend && npx tsx ../models/tests/fixtures/polls/generate.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { computeAverage, type AverageInputPoll } from '../../../../backend/src/services/polls/average.js';

const here = new URL('.', import.meta.url);
const read = (path: string) => readFileSync(new URL(`../../../../backend/src/services/polls/${path}`, here), 'utf8');

// Mulberry32, so the file is the same on every run.
let state = 2028;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
const day = (offset: number) => new Date(Date.UTC(2028, 9, 20 + offset)).toISOString().slice(0, 10);

const AS_OF = day(0);
const POLLSTERS = ['Pollster A', 'pollster a ', 'Pollster B', 'Pollster C', 'Pollster D', 'Pollster E', 'Pollster F'];
const OTHERS = ['Undecided', 'Other', "Don't know", 'Someone else', 'Third party candidate', 'Would not vote'];

function randomPoll(id: string): AverageInputPoll {
  const tenth = random() < 0.5 ? 1 : 10;
  const pct = (low: number, high: number) => between(low * tenth, high * tenth) / tenth;
  const answers: AverageInputPoll['answers'] = [
    { choice: random() < 0.5 ? 'Candidate A' : 'A', pct: pct(40, 52), party: 'DEM', candidateFecId: 'P1' },
    { choice: 'Candidate B', pct: pct(40, 52), party: 'REP', candidateFecId: random() < 0.8 ? 'P2' : null },
  ];
  if (random() < 0.4) answers.push({ choice: 'Candidate C', pct: pct(1, 6), party: 'IND', candidateFecId: null });
  if (random() < 0.15) answers.push({ choice: 'Candidate Á', pct: pct(1, 6), party: null, candidateFecId: null });
  if (random() < 0.1) answers.push({ choice: 'The A Candidate', pct: 9, party: 'DEM', candidateFecId: 'P1' });
  if (random() < 0.7) answers.splice(between(0, answers.length), 0, { choice: pick(OTHERS), pct: pct(1, 9), party: null, candidateFecId: null });
  return {
    id,
    pollster: pick(POLLSTERS),
    endDate: day(between(-38, 2)),
    sampleSize: random() < 0.2 ? null : pick([350, 600, 800, 1000, 1200, 5000, 20000]),
    population: pick(['LV', 'LV', 'RV', 'V', 'A', 'UNKNOWN']),
    isInternal: random() < 0.12,
    answers,
  };
}

const plain = (id: string, pollster: string, end: number, a: number, b: number, rest: Partial<AverageInputPoll> = {}): AverageInputPoll => ({
  id, pollster, endDate: day(end), sampleSize: 1000, population: 'LV', isInternal: false,
  answers: [{ choice: 'Candidate A', pct: a, party: 'DEM', candidateFecId: 'P1' }, { choice: 'Candidate B', pct: b, party: 'REP', candidateFecId: 'P2' }],
  ...rest,
});

const cases: AverageInputPoll[][] = [
  [],
  [plain('old', 'Pollster A', -31, 48, 45)],
  [plain('edge', 'Pollster A', -30, 48, 45)],
  [plain('future', 'Pollster A', 1, 48, 45)],
  [plain('internal', 'Pollster A', -2, 48, 45, { isInternal: true })],
  [plain('tie1', 'Pollster A', -2, 47, 47), plain('tie2', 'Pollster B', -2, 47, 47)],
  [plain('half1', 'Pollster A', 0, 45.5, 45), plain('half2', 'Pollster B', 0, 45.6, 45.1)],
  [plain('none1', 'Pollster A', -1, 50, 44, { sampleSize: null }), plain('none2', 'Pollster B', -3, 46, 47, { sampleSize: null })],
  ...Array.from({ length: 40 }, (_, index) => Array.from({ length: between(1, 9) }, (_unused, n) => randomPoll(`${index}-${n}`))),
];

const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, '');
const otherAnswer = /^const OTHER_ANSWER = .*$/m.exec(read('race-match.ts'))![0];
const output = {
  about: 'Made-up polls and the TypeScript average of each set. Written by generate.ts; do not edit.',
  sourceSha256: createHash('sha256').update(code(read('average.ts')) + code(otherAnswer)).digest('hex'),
  asOf: AS_OF,
  cases: cases.map((polls) => ({ polls, expected: computeAverage(polls, AS_OF) })),
};
const lines = output.cases.map((item) => JSON.stringify(item)).join(',\n');
writeFileSync(new URL('average-v1.json', here), `${JSON.stringify({ ...output, cases: undefined }).slice(0, -1)},"cases":[\n${lines}\n]}\n`);

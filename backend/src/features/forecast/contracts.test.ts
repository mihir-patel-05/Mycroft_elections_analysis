import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CONTRACT_FILES, contractFile, ForecastRunSchema } from './contracts.js';

const folder = new URL('../../../../models/contracts/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, folder), 'utf8');
/** Written by Python (models/tests/test_contract.py), with a made-up number for every state a number can be missing in. */
const sample = () => JSON.parse(read('sample-run.json'));

test('the JSON Schemas Python checks against are up to date', () => {
  for (const name of Object.keys(CONTRACT_FILES) as Array<keyof typeof CONTRACT_FILES>) {
    assert.equal(read(name), contractFile(name), `models/contracts/${name} is out of date. Run \`npm run models:contract\`.`);
  }
});

test('a run written by Python has the shape we read', () => {
  const run = ForecastRunSchema.parse(sample());
  assert.equal(BigInt(run.run.seed), 9_007_199_254_740_993n, 'a 64-bit seed is not rounded');
  assert.deepEqual(run.forecasts.map((seat) => seat.status), ['forecast', 'forecast', 'insufficient_data']);
  assert.deepEqual(run.totals[0].extras.tippingPoints, { 'ME-02': 0.01, PA: 0.3 });
});

test('a mismatch is refused', () => {
  const broken: Array<[string, (run: ReturnType<typeof sample>) => void]> = [
    ['a probability above 1', (run) => { run.forecasts[0].winProbabilityD = 1.2; }],
    ['missing data shown as 50%', (run) => { run.forecasts[2].winProbabilityD = 0.5; }],
    ['no reason for missing data', (run) => { run.forecasts[2].reason = null; }],
    ['no polling shown as a tie', (run) => { run.pollAverages[3].margin = 0; }],
    ['a missing part with a say', (run) => { run.environment.parts[1].weight = 0.2; }],
    ['a renamed field', (run) => { run.leans[0].error = run.leans[0].sd; delete run.leans[0].sd; }],
    ['another version', (run) => { run.contractVersion = '2'; }],
  ];
  for (const [what, breakIt] of broken) {
    const run = sample();
    breakIt(run);
    assert.equal(ForecastRunSchema.safeParse(run).success, false, what);
  }
});

import { readFileSync } from 'node:fs';
import { ElectionResultsResponseSchema, RESULT_CONTRACT_VERSION, type ElectionResultsResponse } from '../../election-results/contracts.js';

/**
 * Nine races from the live API on Nov 28, 2026, for tests. Three were cut to a few counties. They're checked against
 * today's contract, so a change to its shape fails; the version they were saved under doesn't matter.
 */
export function savedResults2026(): ElectionResultsResponse[] {
  const saved = JSON.parse(readFileSync(new URL('./results-2026.json', import.meta.url), 'utf8')) as Array<{ meta: object }>;
  return saved.map((item) => ElectionResultsResponseSchema.parse({ ...item, meta: { ...item.meta, contractVersion: RESULT_CONTRACT_VERSION } }));
}

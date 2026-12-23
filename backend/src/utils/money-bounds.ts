/**
 * Bounds on FEC amounts. They only catch a broken record: the most any candidate has raised is about $2 billion, and
 * single outside-spending lines run to tens of millions. Negative amounts are ordinary (refunds and corrections).
 */
export const MAX_TOTAL_USD = 10_000_000_000;
export const MAX_LINE_USD = 1_000_000_000;

export const isPlausibleAmount = (value: number, max: number) => Number.isFinite(value) && Math.abs(value) <= max;

/** Fields beside the amounts in a totals row. An image number is a string of 18 digits. */
const NOT_AMOUNTS = new Set(['candidateElectionYear', 'lastReportYear', 'lastReportTypeFull', 'lastBeginningImageNumber']);

/** The names of the amounts in a totals row that cannot be right. OpenFEC sends some amounts as decimal strings. */
export function implausibleTotals(row: Record<string, unknown>): string[] {
  return Object.entries(row)
    .filter(([key, value]) => !NOT_AMOUNTS.has(key) && (typeof value === 'number' || typeof value === 'string') && !isPlausibleAmount(Number(value), MAX_TOTAL_USD))
    .map(([key]) => key);
}

/** True, with a log line, when a row must not replace what is stored. The value itself is not logged. */
export function refuseTotals(who: string, row: Record<string, unknown>): boolean {
  const fields = implausibleTotals(row);
  if (fields.length > 0) console.error(`❌ FEC totals for ${who} are out of range (${fields.join(', ')}); kept the stored ones`);
  return fields.length > 0;
}

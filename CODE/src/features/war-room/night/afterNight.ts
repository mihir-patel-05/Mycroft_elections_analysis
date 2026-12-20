/**
 * The night of Nov 3, 2026 is over: the last polls (Alaska's Aleutians) closed at 1 AM ET on Nov 4, and Kalshi has
 * since settled its 2026 markets. Panels that need live prices say the markets have closed instead of "waiting".
 */
export const NIGHT_OVER_AT = Date.parse("2026-11-04T06:00:00Z");

export const nightOver = (now: number = Date.now()) => now >= NIGHT_OVER_AT;

/** What a panel says when it has no market price: closed after the night, otherwise why it is missing. */
export function noPrice(now: number, before: string): string {
  return nightOver(now) ? "Kalshi's 2026 markets have closed" : before;
}

/**
 * When polls closed on Nov 3, 2026, in Eastern time (UTC−5). The web app keeps the same table with its notes and
 * sources (pollClosings.ts); a test checks that the two agree.
 */
const et = (hour: number, minute = 0) => Date.UTC(2026, 10, 3, hour + 5, minute) / 1000;

const CLOSE: Array<[number, string[]]> = [
  [et(18), ['IN', 'KY']],
  [et(19), ['FL', 'GA', 'NH', 'SC', 'VA', 'VT']],
  [et(19, 30), ['NC', 'OH', 'WV']],
  [et(20), ['AL', 'CT', 'DC', 'DE', 'IL', 'KS', 'MA', 'MD', 'ME', 'MI', 'MO', 'MS', 'NJ', 'OK', 'PA', 'RI', 'SD', 'TN', 'TX']],
  [et(20, 30), ['AR']],
  [et(21), ['AZ', 'CO', 'IA', 'LA', 'MN', 'ND', 'NE', 'NM', 'NY', 'WI', 'WY']],
  [et(22), ['ID', 'MT', 'NV', 'UT']],
  [et(23), ['CA', 'OR', 'WA']],
  [et(24), ['AK', 'HI']],
];
/** States where some polls closed later than most. */
const LAST: Record<string, number> = {
  IN: et(19), KY: et(19), FL: et(20), NH: et(20), KS: et(21), MI: et(21), SD: et(21), TX: et(21), ND: et(23), NE: et(22), ID: et(23), AK: et(25),
};

/** Epoch seconds: `first` is when most of the state's polls closed, `last` when all had. */
export const POLL_CLOSINGS: ReadonlyMap<string, { first: number; last: number }> = new Map(
  CLOSE.flatMap(([first, states]) => states.map((state) => [state, { first, last: LAST[state] ?? first }] as const)),
);

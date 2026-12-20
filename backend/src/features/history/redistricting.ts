/**
 * Whether a House district is the same place in two elections.
 *
 * Between censuses a state's lines change only when its legislature or a court redraws them. 2004 and 2006 are Texas's
 * and Georgia's own redraws, Maine's regular one and Pennsylvania's Act 34 (Vieth v. Jubelirer); 2016 to 2020 are
 * court-ordered maps; 2024 is Alabama, Georgia and Louisiana under the Voting Rights Act, and North Carolina and New York.
 */

/** A copy of CODE/src/features/election-monitor/map/redistricting-2026.json, which the API's image doesn't hold. A test checks the two agree. */
export const REDREW_FOR_2026 = ['AL', 'CA', 'FL', 'LA', 'MO', 'NC', 'OH', 'TN', 'TX', 'UT'];

/** The first general election on new lines, and the states that had them. Every state redraws after a census. */
const NEW_LINES: ReadonlyArray<{ year: number; states: readonly string[] | 'all' }> = [
  { year: 2004, states: ['ME', 'PA', 'TX'] },
  { year: 2006, states: ['GA', 'TX'] },
  { year: 2012, states: 'all' },
  { year: 2016, states: ['FL', 'NC', 'VA'] },
  { year: 2018, states: ['PA'] },
  { year: 2020, states: ['NC'] },
  { year: 2022, states: 'all' },
  { year: 2024, states: ['AL', 'GA', 'LA', 'NC', 'NY'] },
  { year: 2026, states: REDREW_FOR_2026 },
];

/** We haven't checked the lines used before this election, so they are never called the same. */
export const LINES_CHECKED_FROM = 2002;

/**
 * True only when we can vouch that a state's House lines are the same in two elections. One at-large seat in both
 * (`atLarge`) is the whole state, so it never changes.
 */
export function sameLines(state: string, from: number, to: number, atLarge = false): boolean {
  if (atLarge || from === to) return true;
  const [first, last] = from < to ? [from, to] : [to, from];
  if (first < LINES_CHECKED_FROM) return false;
  return !NEW_LINES.some((change) => change.year > first && change.year <= last && (change.states === 'all' || change.states.includes(state)));
}

/** States with one House seat today. */
const ONE_SEAT = new Set(['AK', 'DE', 'ND', 'SD', 'VT', 'WY']);

/** True when a district's result from `year` was held on lines that have changed since. Montana's one seat became two in 2022. */
export function onEarlierLines(district: string, year: number, today: number): boolean {
  const state = district.slice(0, 2);
  return !sameLines(state, year, today, district.endsWith('-00') && ONE_SEAT.has(state));
}

/**
 * The name of a House election's lines. Two elections with the same name compare by district, apart from the states that
 * redrew in between. Elections before `LINES_CHECKED_FROM` each get their own name, because we can't vouch for any pair.
 */
export function linesOf(year: number): string {
  return year < LINES_CHECKED_FROM ? `${year} lines, not checked` : `Drawn after the ${Math.floor((year - 2) / 10) * 10} census`;
}

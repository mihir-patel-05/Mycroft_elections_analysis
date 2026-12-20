import { STATE_FIPS_TO_POSTAL } from '../../services/census/census-client.js';
import { stateNames } from '../../services/kalshi/shared.js';
import { COUNTY_NAMES } from './county-names.js';

export type Geography = 'state' | 'district' | 'county';
export interface Place { id: string; kind: Geography; state: string }

export const STATE_NAMES: Readonly<Record<string, string>> = { ...stateNames, DC: 'District of Columbia' };

/** "PA", "PA-07", "AK-00" or "42101"; null for anything else. DC votes for president only, so it has no district. */
export function parsePlace(id: string): Place | null {
  if (STATE_NAMES[id]) return { id, kind: 'state', state: id };
  const district = /^([A-Z]{2})-\d{2}$/.exec(id);
  if (district && STATE_NAMES[district[1]] && district[1] !== 'DC') return { id, kind: 'district', state: district[1] };
  const state = /^\d{5}$/.test(id) ? countyState(id) : undefined;
  return state ? { id, kind: 'county', state } : null;
}

export const countyState = (fips: string): string | undefined => {
  const state = STATE_FIPS_TO_POSTAL[fips.slice(0, 2)];
  return state && STATE_NAMES[state] ? state : undefined;
};

/** "Pennsylvania", "Pennsylvania District 7", "Alaska at-large", "Philadelphia County". */
export function placeName({ id, kind, state }: Place): string {
  if (kind === 'county') return COUNTY_NAMES.get(id) ?? `County ${id}`;
  if (kind === 'state') return STATE_NAMES[state];
  const district = Number(id.slice(3));
  return district === 0 ? `${STATE_NAMES[state]} at-large` : `${STATE_NAMES[state]} District ${district}`;
}

export const countiesOf = (state: string): string[] => [...COUNTY_NAMES.keys()].filter((fips) => countyState(fips) === state);

/**
 * Counties that aren't the same place before and after a year. Connecticut's planning regions replaced its counties in
 * Census data in 2022, but its votes still come by county, so they are told apart by their codes instead.
 */
const COUNTY_CHANGES: ReadonlyArray<{ year: number; counties: readonly string[] }> = [
  // Broomfield, CO was made from parts of Adams, Boulder, Jefferson and Weld in November 2001.
  { year: 2001, counties: ['08014', '08001', '08013', '08059', '08123'] },
  // Bedford city, VA became part of Bedford County in July 2013.
  { year: 2013, counties: ['51515', '51019'] },
];
const isPlanningRegion = (fips: string) => /^091[1-9]0$/.test(fips);

/** True when the county, or its code, isn't the same place in both elections. `from` and `to` are the codes each election has. */
export function countyChanged(fips: string, from: { year: number; codes: ReadonlySet<string> }, to: { year: number; codes: ReadonlySet<string> }): boolean {
  if (COUNTY_CHANGES.some((change) => change.counties.includes(fips) && from.year < change.year && to.year >= change.year)) return true;
  if (!fips.startsWith('09')) return false;
  const regions = ({ codes }: { codes: ReadonlySet<string> }) => [...codes].some(isPlanningRegion);
  const counties = ({ codes }: { codes: ReadonlySet<string> }) => [...codes].some((code) => code.startsWith('090'));
  return (regions(from) && counties(to) && !regions(to)) || (counties(from) && regions(to) && !regions(from));
}

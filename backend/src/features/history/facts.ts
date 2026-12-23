/** Census facts for a place, from the ACS rows the demographics sync stores. */
import type { SourceNote } from '../../utils/v1-http.js';
import { computeMetrics } from '../../services/census/acs-metrics.js';
import { ACS_METRICS, type AcsMetric } from '../../services/census/acs-variables.js';
import type { PlaceFacts } from './contracts.js';
import type { Db } from './past-results.js';
import type { Geography } from './places.js';

const metric = (key: string): AcsMetric => {
  const found = ACS_METRICS.find((item) => item.key === key);
  if (!found) throw new Error(`No ACS metric called ${key}`);
  return found;
};
const METRICS = [metric('population'), metric('median_household_income'), metric('education_ba_plus')];
/** Each row holds about a hundred variables; these are the ones the three facts need. */
const VARIABLES = [...new Set(METRICS.flatMap((item) =>
  item.kind === 'count' ? item.vars : item.kind === 'share' ? [...item.numerator, ...item.denominator] : [item.variable]))];

const GEO_TYPES = { state: 'STATE', county: 'COUNTY', district: 'CONGRESSIONAL_DISTRICT' } as const;

export function factsOf(estimates: Record<string, number | null>): PlaceFacts {
  const [population, income, bachelors] = computeMetrics([{ estimates, moes: {} }], METRICS).map((item) => item.value);
  return {
    population,
    // People per square mile needs land area, which nothing we hold has.
    density: null,
    medianIncome: income,
    bachelors: bachelors === null ? null : Math.round(bachelors * 1000) / 10,
  };
}

export interface Facts { byPlace: Map<string, PlaceFacts>; source: SourceNote }

/** Null when the Census data isn't loaded. */
export async function loadFacts(db: Db, geography: Geography, acsYear: number, place: { state?: string | null; id?: string } = {}): Promise<Facts | null> {
  const type = GEO_TYPES[geography];
  const state = place.state ?? null;
  const id = place.id ?? null;
  const rows = await db.$queryRaw<Array<{ id: string | null; estimates: Record<string, number | null> | null }>>`
    SELECT area.id, (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(area.estimates) e WHERE e.key = ANY(${VARIABLES})) AS estimates
    FROM (
      SELECT CASE geo_type WHEN 'STATE' THEN state_code WHEN 'COUNTY' THEN county_fips ELSE state_code || '-' || district_code END AS id, estimates
      FROM area_demographics
      WHERE geo_type = ${type}::"DemographicGeoType" AND acs_year = ${acsYear} AND (${state}::text IS NULL OR state_code = ${state})
    ) area
    WHERE ${id}::text IS NULL OR area.id = ${id}`;
  const byPlace = new Map(rows.flatMap((row) => (row.id && row.estimates ? [[row.id, factsOf(row.estimates)] as const] : [])));
  if (!byPlace.size) return null;
  return {
    byPlace,
    source: {
      name: `U.S. Census Bureau, American Community Survey ${acsYear - 4}–${acsYear}`,
      url: 'https://www.census.gov/programs-surveys/acs',
      asOf: null,
      note: 'Estimates averaged over five years. People per square mile isn\'t available, because we don\'t hold land areas.',
    },
  };
}

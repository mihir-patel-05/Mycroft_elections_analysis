import type { PlaceFacts } from "../api/types";
import { DASH, percent, votes } from "../format";

/** The four Census facts a comparison can sort by, filter on and plot. */
export type FactKey = keyof PlaceFacts;
export interface FactInfo {
  key: FactKey;
  /** Its name in the address: ?pop=10000-50000. */
  param: string;
  label: string;
  /** Column heading. */
  short: string;
  unit: string;
  /** Spread over several powers of ten, so the chart uses a log scale. */
  log: boolean;
  /** "with the highest …", in the chart's text summary. */
  noun: string;
}

export const FACTS: FactInfo[] = [
  { key: "population", param: "pop", label: "Population", short: "Population", unit: "people", log: true, noun: "populations" },
  { key: "density", param: "density", label: "Density", short: "Per sq mi", unit: "people per square mile", log: true, noun: "density" },
  { key: "medianIncome", param: "income", label: "Median household income", short: "Income", unit: "dollars a year", log: false, noun: "median income" },
  { key: "bachelors", param: "degree", label: "Bachelor’s degree or more", short: "Degree", unit: "percent of adults 25 and over", log: false, noun: "share of adults with a degree" },
];
export const factInfo = (key: FactKey) => FACTS.find((fact) => fact.key === key)!;

export function factText(key: FactKey, value: number | null | undefined) {
  if (value === null || value === undefined) return DASH;
  if (key === "bachelors") return percent(value);
  if (key === "medianIncome") return `$${votes(Math.round(value))}`;
  return votes(key === "density" && value < 10 ? Math.round(value * 10) / 10 : Math.round(value));
}

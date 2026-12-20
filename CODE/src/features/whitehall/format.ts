import type { Party } from "./api/types";

/**
 * How Whitehall writes numbers. A margin is Democratic minus Republican, in points of all votes cast. Missing is
 * a dash, never 0. Wording is the same in both directions.
 */
export const DASH = "–";

const whole = new Intl.NumberFormat("en-US");
export const votes = (value: number | null | undefined) => (value === null || value === undefined ? DASH : whole.format(value));
export const percent = (value: number | null | undefined, digits = 1) => (value === null || value === undefined ? DASH : `${value.toFixed(digits)}%`);
/** A price from 0 to 1 as cents: "72¢". */
export const price = (value: number | null | undefined) => (value === null || value === undefined ? DASH : `${Math.round(value * 100)}¢`);

/** One decimal, or two below a tenth of a point, so a margin of 0.04 never reads as 0.0. */
export function points(value: number) {
  const size = Math.abs(value);
  return size > 0 && size < 0.1 ? size.toFixed(2) : size.toFixed(1);
}

export const PARTY_NAMES: Record<Party, string> = { D: "Democratic", R: "Republican", O: "Other" };
export const PARTY_PLURALS: Record<Party, string> = { D: "Democrats", R: "Republicans", O: "other parties" };
export const sideOf = (margin: number | null | undefined): Party | null => (!margin ? null : margin > 0 ? "D" : "R");

/** "D+4.2", "R+4.2", "Tie". */
export function margin(value: number | null | undefined) {
  if (value === null || value === undefined) return DASH;
  return value === 0 ? "Tie" : `${value > 0 ? "D" : "R"}+${points(value)}`;
}

/** "4.2 points toward Democrats". Never "surge" or "collapse". */
export function swing(value: number | null | undefined) {
  if (value === null || value === undefined) return DASH;
  if (value === 0) return "No change";
  return `${points(value)} ${points(value) === "1.0" ? "point" : "points"} toward ${PARTY_PLURALS[value > 0 ? "D" : "R"]}`;
}

const ET = "America/New_York";
type When = number | string | Date;
/** Numbers are epoch seconds, as the replay API sends them. */
const toDate = (when: When) => (typeof when === "number" ? new Date(when * 1000) : new Date(when));
const clock = new Intl.DateTimeFormat("en-US", { timeZone: ET, hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-US", { timeZone: ET, month: "short", day: "numeric" });
const dayYear = new Intl.DateTimeFormat("en-US", { timeZone: ET, month: "short", day: "numeric", year: "numeric" });

/** "9:05 PM ET". */
export const timeEt = (when: When) => `${clock.format(toDate(when)).replace(/ /g, " ")} ET`;
/** "Nov 3, 9:05 PM ET". */
export const dateTimeEt = (when: When | null | undefined) => (when === null || when === undefined ? DASH : `${day.format(toDate(when))}, ${timeEt(when)}`);
/** "Nov 3, 2026". */
export const dateEt = (when: When | null | undefined) => (when === null || when === undefined ? DASH : dayYear.format(toDate(when)));

/** A source can be dated by day, "2026-11-02". Read as a moment, that would show the evening before in Eastern time. */
export const isDay = (asOf: string) => /^\d{4}-\d{2}-\d{2}$/.test(asOf);
/** When a source was current: "Nov 3, 2026, 6:00 PM ET", or "Nov 2, 2026" for a day. With the year: sources go back to 1976. */
export const asOfEt = (asOf: string) => (isDay(asOf) ? dateEt(`${asOf}T12:00:00Z`) : `${dateEt(asOf)}, ${timeEt(asOf)}`);

/** "64%". Never rounds a count that is not finished up to 100%, or a first trickle down to 0%. */
export function shareCounted(percent: number | null): string {
  if (percent === null) return DASH;
  if (percent > 0 && percent < 1) return "<1%";
  if (percent > 99 && percent < 100) return ">99%";
  return `${percent > 100 ? Number(percent.toFixed(1)) : Math.floor(percent)}%`;
}

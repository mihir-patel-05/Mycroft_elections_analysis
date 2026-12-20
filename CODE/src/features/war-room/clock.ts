/**
 * Clock text in Eastern time. Daylight saving ends on Nov 1, 2026,
 * so election night runs on EST (UTC−5).
 */

const etFormat = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "America/New_York" });
const etShort = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/New_York" });
const etDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

/** "13:12:04", Eastern time. */
export const etClock = (ms: number) => etFormat.format(ms);
/** "19:30", Eastern time. */
export const etHourMinute = (ms: number) => etShort.format(ms);
/** "OCT 29", Eastern time. */
export const etDate = (ms: number) => etDay.format(ms).toUpperCase();

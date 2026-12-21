/**
 * The 2028 dates we can show, and where each was read. A date is here only if its page gives it; anything the parties or
 * the states haven't settled has `date: null` and is shown as "Not set yet". Checked Dec 21, 2026.
 */
export const CHECKED_ON = "2026-12-21";
export const ELECTION_DAY = "2028-11-07";
export const ELECTION_DAY_LABEL = "Tue, Nov 7, 2028";

export interface CalendarEntry {
  /** YYYY-MM-DD, or null when nobody has set it. */
  date: string | null;
  /** The last day, for an event longer than one. */
  end?: string;
  what: string;
  note?: string;
  /** A party's plan that a state still has to hold its primary by. */
  planned?: boolean;
  source?: { name: string; url: string };
}

const DNC_PLAN = {
  name: "Ballotpedia, Jul 31, 2026",
  url: "https://news.ballotpedia.org/2026/07/31/democratic-national-committee-announces-proposed-early-states-for-2028-democratic-presidential-calendar/",
};
const DNC_VOTE = {
  name: "AP via PBS News, Aug 15, 2026",
  url: "https://www.pbs.org/newshour/amp/politics/democrats-2028-presidential-calendar-gives-black-and-latino-voters-and-union-members-an-early-say",
};
/** The full DNC endorsed the calendar on Aug 15; for these four, the report of that vote says only "February". */
const FEBRUARY = "Day proposed by the party's rules committee.";

export const CALENDAR: CalendarEntry[] = [
  { date: "2028-01-22", what: "South Carolina Democratic primary", planned: true, source: DNC_VOTE },
  { date: "2028-02-01", what: "Nevada Democratic primary", planned: true, source: DNC_VOTE },
  { date: "2028-02-08", what: "New Hampshire Democratic primary", planned: true, note: `${FEBRUARY} State law, not the party, sets New Hampshire's date.`, source: DNC_PLAN },
  { date: "2028-02-15", what: "New Mexico Democratic primary", planned: true, note: FEBRUARY, source: DNC_PLAN },
  { date: "2028-02-22", what: "Michigan Democratic primary", planned: true, note: FEBRUARY, source: DNC_PLAN },
  { date: "2028-02-29", what: "Virginia Democratic primary", planned: true, note: FEBRUARY, source: DNC_PLAN },
  { date: null, what: "Republican early contests", note: "The RNC kept Iowa first. We have found no dates for its early states.", source: { name: "KTTC, Sep 10, 2026", url: "https://www.kttc.com/2026/09/10/gop-keep-iowa-first-2028-primary-caucus-calendar/" } },
  { date: null, what: "Every other state's primary or caucus, and its filing deadline", note: "We add a date once it is final and we can link to it." },
  { date: null, what: "Republican convention, Houston", note: "The city is chosen; the days are not.", source: { name: "Texas Tribune, Aug 25, 2023", url: "https://www.texastribune.org/2023/08/25/houston-republican-national-convention-2028/" } },
  { date: "2028-08-07", end: "2028-08-10", what: "Democratic convention, Philadelphia", source: { name: "ABC7 News, Dec 14, 2026", url: "https://abc7news.com/post/dnc-news-democratic-national-committee-chooses-philadelphia-2028-convention-xfinity-mobile-arena/20158640/" } },
  { date: ELECTION_DAY, what: "Election day", note: "President, Senate and House.", source: { name: "3 U.S.C. § 21", url: "https://www.law.cornell.edu/uscode/text/3/21" } },
  { date: "2028-12-19", what: "Electors vote in their states", note: "The first Tuesday after the second Wednesday in December.", source: { name: "3 U.S.C. § 7", url: "https://www.law.cornell.edu/uscode/text/3/7" } },
  { date: "2029-01-06", what: "Congress counts the electoral votes", source: { name: "3 U.S.C. § 15", url: "https://www.law.cornell.edu/uscode/text/3/15" } },
  { date: "2029-01-20", what: "The president takes office", source: { name: "National Archives", url: "https://www.archives.gov/electoral-college/key-dates" } },
];

const DAY_MS = 86_400_000;
/** Whole days from one YYYY-MM-DD to another. Negative once it has passed. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** "685 days", "1 day", "Today", or null once election day has passed. */
export function countdown(today: string, day = ELECTION_DAY): string | null {
  const days = daysBetween(today, day);
  if (days < 0) return null;
  return days === 0 ? "Today" : `${days} ${days === 1 ? "day" : "days"}`;
}

import type { Side } from "@/features/simulator/model";
import type { SourceNote } from "./api/types";

export interface SenateSeat2028 {
  /** The party holding the seat now. An independent counts with the party they caucus with. */
  holder: Side;
  senator: string;
  /** Set only when the senator has said they are not running, with where that was reported. */
  retiring?: { source: string };
  /** A special election for the rest of a term. */
  special?: boolean;
}

/** The day every fact in this file was checked. Appointments and retirements after it are not here. */
export const SENATE_SEATS_AS_OF = "2026-12-21";

/** Senators whose terms end on January 3, 2029: the official list, and the source for each seat below but Tennessee's. */
const CLASS_3 = "https://www.senate.gov/senators/Class_III.htm";
const TENNESSEE = "https://rollcall.com/2026/12/11/senators-governor-appointments-klobuchar-blackburn-tuberville";
/** 23 states with two Democratic senators, 10 split and 17 with two Republicans: 56 to 44. */
const NEXT_SENATE = "https://www.pewresearch.org/short-reads/2026/11/23/democratic-wave-sweeps-in-more-split-senate-delegations/";

/** The Senate seats on the November 2028 ballot, by state code: the 34 Class 3 seats, and Tennessee's special election. */
export const SENATE_SEATS_2028: Record<string, SenateSeat2028> = {
  AL: { holder: "R", senator: "Katie Britt" },
  AK: { holder: "R", senator: "Lisa Murkowski" },
  AZ: { holder: "D", senator: "Mark Kelly" },
  AR: { holder: "R", senator: "John Boozman" },
  CA: { holder: "D", senator: "Alex Padilla" },
  CO: { holder: "D", senator: "Michael Bennet" },
  CT: { holder: "D", senator: "Richard Blumenthal" },
  FL: { holder: "R", senator: "Ashley Moody" },
  GA: { holder: "D", senator: "Raphael Warnock" },
  HI: { holder: "D", senator: "Brian Schatz" },
  ID: { holder: "R", senator: "Mike Crapo" },
  IL: { holder: "D", senator: "Tammy Duckworth" },
  IN: { holder: "R", senator: "Todd Young" },
  IA: { holder: "R", senator: "Chuck Grassley" },
  KS: { holder: "R", senator: "Jerry Moran" },
  KY: { holder: "R", senator: "Rand Paul" },
  LA: { holder: "R", senator: "John Kennedy" },
  MD: { holder: "D", senator: "Chris Van Hollen" },
  MO: { holder: "R", senator: "Eric Schmitt" },
  NV: { holder: "D", senator: "Catherine Cortez Masto" },
  NH: { holder: "D", senator: "Maggie Hassan" },
  NY: { holder: "D", senator: "Chuck Schumer", retiring: { source: "https://www.cbsnews.com/news/chuck-schumer-retiring-2028-senate-democrats/" } },
  NC: { holder: "R", senator: "Ted Budd" },
  ND: { holder: "R", senator: "John Hoeven" },
  OH: { holder: "D", senator: "Sherrod Brown" },
  OK: { holder: "R", senator: "James Lankford" },
  OR: { holder: "D", senator: "Ron Wyden" },
  PA: { holder: "D", senator: "John Fetterman" },
  SC: { holder: "R", senator: "Tim Scott" },
  SD: { holder: "R", senator: "John Thune" },
  TN: { holder: "R", senator: "Marsha Blackburn", special: true },
  UT: { holder: "R", senator: "Mike Lee" },
  VT: { holder: "D", senator: "Peter Welch" },
  WA: { holder: "D", senator: "Patty Murray" },
  WI: { holder: "R", senator: "Ron Johnson" },
};

/** What a name and a party can't say about a seat, and where it was reported. */
export const SENATE_SEAT_NOTES: Record<string, { text: string; source: string }> = {
  TN: { text: "Special election for the last two years of the term. Blackburn was elected governor and leaves in January 2027; the senator she appoints had not been named.", source: TENNESSEE },
};

/**
 * Seats that don't vote in November 2028, in the Senate that sits from January 3, 2027: 56 Democratic and 44
 * Republican after the 2026 election, less the 16 and 19 above. Angus King (ME) and Bernie Sanders (VT) are
 * independents who caucus with Democrats, so they count with them.
 */
export const SENATE_NOT_UP_2028: Record<Side, number> = { D: 40, R: 25 };
export const SENATE_NOT_UP_NOTE =
  "Democrats' 40 seats not up include two independents who caucus with them, Angus King (ME) and Bernie Sanders (VT), and Amy Klobuchar's Minnesota seat, which has its own special election on November 2, 2027.";

export const SENATE_SEATS_SOURCES: SourceNote[] = [
  { name: "U.S. Senate, Class III senators", url: CLASS_3, asOf: SENATE_SEATS_AS_OF },
  { name: "Roll Call, senators leaving to be governors", url: TENNESSEE, asOf: "2026-12-11" },
  { name: "Pew Research Center, the 2026 results by state", url: NEXT_SENATE, asOf: "2026-11-23" },
];

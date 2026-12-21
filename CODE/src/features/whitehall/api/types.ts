/**
 * The /api/v1 answers Whitehall's Phase 2 screens read (docs/plans/phase-2-contracts.md). The API checks the same
 * shapes with Zod in backend/src/features/history/contracts.ts and backend/src/features/replay/contracts.ts.
 *
 * Conventions: shares and margins are percentages of ALL votes cast, in points. A margin is the Democratic share
 * minus the Republican share, so a positive margin is a Democratic lead and a positive swing is toward Democrats.
 * Null means unknown, never zero.
 */

export type Party = "D" | "R" | "O";
export type Office = "president" | "senate" | "house";
export type Geography = "state" | "district" | "county";
/** "2024-president", "2026-house". */
export type ElectionId = string;
/** "PA" (state), "PA-07" (House district; at-large is "AK-00"), "42017" (county FIPS). */
export type PlaceId = string;
/** "PA-07", "GA-SEN", as in war-room/raceCodes.ts. No state has two Senate races in 2026. */
export type RaceCode = string;

export interface SourceNote {
  name: string;
  url: string | null;
  asOf: string | null;
  note?: string;
}

export interface V1Meta {
  contractVersion: string;
  generatedAt: string;
  sources: SourceNote[];
  limitations: string[];
  isMockData: boolean;
}

/** A screen's data, or the plain reason there is none ("We only recorded election night 2026"). */
export type Available<T> = ({ available: true } & T) | { available: false; reason: string };

/* ---------------------------------- GET /api/v1/elections ---------------------------------- */

export interface ElectionInfo {
  id: ElectionId;
  year: number;
  office: Office;
  /** "2024 President". */
  label: string;
  geographies: Geography[];
  /** Provisional until every race in it is certified. Past elections are final. */
  status: "final" | "provisional";
  source: SourceNote;
  /** District lines in force, for House elections: two elections compare by district only when these match. */
  lines?: string;
  hasReplay: boolean;
  hasScorecard: boolean;
  note?: string;
}
export interface ElectionsData { elections: ElectionInfo[] }

/* ------- GET /api/v1/compare?from=2020-president&to=2024-president&geography=county[&state=PA] ------- */

export interface Tally { d: number; r: number; o: number; total: number }
export type CompareStatus =
  | "compared"
  /** The county or its code does not exist in both years (Connecticut's planning regions). */
  | "boundaries-changed"
  /** The state redrew its House districts between the two elections. */
  | "redrawn"
  | "unopposed"
  /** No race for this office here in one of the two years (a state with no Senate race). */
  | "no-contest"
  /** The source has no number (Alaska by county). */
  | "no-result";

export interface PlaceFacts {
  population: number | null;
  /** People per square mile. */
  density: number | null;
  medianIncome: number | null;
  /** Percent of adults 25 and over with a bachelor's degree or more. */
  bachelors: number | null;
}
export interface CompareRow {
  place: PlaceId;
  name: string;
  state: string;
  from: Tally | null;
  to: Tally | null;
  marginFrom: number | null;
  marginTo: number | null;
  /** marginTo - marginFrom. Null unless `status` is "compared". */
  swing: number | null;
  status: CompareStatus;
  /** True while a race behind `to` or `from` is not certified. */
  provisional: boolean;
  facts: PlaceFacts | null;
}
export interface CompareData {
  from: ElectionInfo;
  to: ElectionInfo;
  geography: Geography;
  /** President against House, say: part of the swing is the candidates. The screen shows a "Different offices" chip. */
  differentOffices: boolean;
  formula: string;
  rows: CompareRow[];
  counts: Record<CompareStatus, number>;
  factsSource: SourceNote | null;
}

/* ---------------------------------- GET /api/v1/places/:id ---------------------------------- */

export interface PlaceCandidate { name: string; party: Party; partyLabel: string; votes: number | null; pct: number | null; writeIn?: boolean }
export interface PlaceElection {
  election: ElectionInfo;
  /** The race this result belongs to, for a link to its page. Null for president. */
  raceCode: RaceCode | null;
  special: boolean;
  stage: "general" | "runoff";
  tally: Tally | null;
  margin: number | null;
  candidates: PlaceCandidate[];
  status: "ok" | "unopposed" | "no-result";
  provisional: boolean;
  /** A House result from before the district was redrawn: the same number, a different place. */
  earlierLines: boolean;
  /** "Won on earlier district lines". */
  note?: string;
}
export interface PlaceData {
  place: { id: PlaceId; kind: Geography; name: string; state: string };
  /** Newest first. */
  elections: PlaceElection[];
  facts: PlaceFacts | null;
  factsSource: SourceNote | null;
}

/* ---------------------------------- GET /api/v1/replay/:year ---------------------------------- */

/** Epoch seconds, UTC. Replay series use numbers because there are tens of thousands of them. */
export type Epoch = number;

export interface ReplayCandidate { id: string; name: string; party: Party; partyLabel: string }
export interface ReplayContest {
  code: RaceCode;
  contestId: string;
  office: "senate" | "house";
  state: string;
  district: string | null;
  kind: "normal" | "unopposed" | "ranked-choice" | "runoff";
  /** When the last polls in the race's state closed. Null when unknown. */
  pollsClose: Epoch | null;
  candidates: ReplayCandidate[];
  /**
   * Only the frames where the count changed: [frame index, the snapshot's own as-of time, votes for each candidate
   * in `candidates` order]. At a moment T, show the newest entry whose frame is at or before T.
   */
  points: number[][];
  /** The count we divide by: certified where the state has certified, otherwise the locked count. */
  final: { votes: number[]; total: number; certified: boolean; asOf: Epoch };
  /** Stretches with no snapshot while votes were being counted. Drawn as gaps, never joined. */
  gaps: Array<[Epoch, Epoch]>;
}
export interface ReplayCall {
  code: RaceCode;
  /** "runoff" sends the candidate to a runoff. Nobody has won the seat. */
  kind: "winner" | "runoff";
  candidateId: string;
  party: Party;
  at: Epoch;
  /** False when the source gave no time and `at` is when we first saw the call. */
  sourceTime: boolean;
  /** "civicAPI decision desk". Never ours. */
  calledBy: string;
  retractedAt: Epoch | null;
}
export type ReplayData = Available<{
  year: number;
  start: Epoch;
  firstClose: Epoch;
  lastCall: Epoch;
  end: Epoch;
  /** Every moment the scrubber can stop on, ascending: 5 minutes apart on the night, hourly later. */
  frames: Epoch[];
  contests: ReplayContest[];
  /** In order of time. */
  calls: ReplayCall[];
}>;

/** GET /api/v1/replay/:year/prices. Hourly marks, never a joined line, and labelled "market price (Kalshi, hourly)". */
export type ReplayPricesData = Available<{
  venue: "Kalshi";
  priceType: string;
  /** Points are [hour, Democratic price, Republican price], prices from 0 to 1, null when there was none. */
  contests: Array<{ code: RaceCode; points: Array<[Epoch, number | null, number | null]> }>;
}>;

/** GET /api/v1/replay/:year/races/:code. Every stored snapshot, not only the frames. */
export type ReplayRaceData = Available<{
  /** `points` here start with the snapshot's as-of time twice, so the same reader works: [as-of, as-of, votes…]. */
  contest: ReplayContest;
  calls: ReplayCall[];
  prices: Array<[Epoch, number | null, number | null]>;
  counties: Array<{ fips: string; name: string; points: number[][]; final: { votes: number[]; total: number }; gaps: Array<[Epoch, Epoch]> }>;
}>;

/** Reached at a known time, or somewhere inside a gap (a range), or not at all. */
export type Milestone = { at: Epoch } | { from: Epoch; to: Epoch } | null;
export interface CountRow {
  place: PlaceId;
  name: string;
  state: string;
  /** The final count of every race behind this row. */
  finalTotal: number;
  certified: boolean;
  pollsClose: Epoch | null;
  p50: Milestone;
  p90: Milestone;
  p99: Milestone;
  /** Margin when 10% of the final count was in, the final margin, and the difference. Positive is toward Democrats. */
  marginAt10: number | null;
  finalMargin: number | null;
  shift: number | null;
  /** The count went down at least once, because the state corrected it. */
  wentDown: boolean;
  gaps: Array<[Epoch, Epoch]>;
  /** [time, votes counted, Democratic votes, Republican votes]. */
  points: Array<[Epoch, number, number, number]>;
}
/** GET /api/v1/replay/:year/count?office=senate|house[&state=NH]. States, or one state's counties. */
export type CountData = Available<{ office: "senate" | "house"; state: string | null; rows: CountRow[] }>;

/* ---------------------------------- GET /api/v1/scorecard/:year ---------------------------------- */

export type SignalId = "kalshi-price" | "poll-average";
export interface SignalScore {
  id: SignalId;
  /** "Kalshi market price", "Polling average". Never "our forecast". */
  label: string;
  type: "market price" | "poll average";
  scored: number;
  /** Every 2026 race: 470. Shown beside every score. */
  of: number;
  /** Why the rest were not scored. `codes` names the races, `count` of them. */
  notScored: Array<{ reason: string; count: number; codes: RaceCode[] }>;
  /** Mean squared error of the price as a probability. Lower is better. Null for a signal that is not a probability. */
  brier: number | null;
  calledRight: { right: number; of: number };
  /** Mean absolute error of the margin, in points. Null for a price, which is not a margin. */
  averageError: number | null;
  provisional: number;
  certified: number;
  source: SourceNote;
}
export interface RaceSignal {
  signal: SignalId;
  /** The favourite's price from 0 to 1, or the leader's polling margin in points. */
  value: number;
  /** Null when its sides were exactly level. That never counts as right. */
  favours: Party | null;
  asOf: string;
  right: boolean;
  /** Squared error for a price, absolute margin error in points for a poll average. */
  error: number;
}
export interface RaceScore {
  code: RaceCode;
  state: string;
  office: "senate" | "house";
  winner: Party | null;
  winnerName: string | null;
  /** Final margin, Democratic minus Republican, in points. */
  margin: number | null;
  certified: boolean;
  signals: RaceSignal[];
}
export type ScorecardData = Available<{
  year: number;
  /** ISO time. 6:00 PM ET on Nov 3 by default. */
  cutoff: string;
  signals: SignalScore[];
  /** Every signal scored on only the races all of them cover, so the comparison is fair. */
  sameRaces: { races: number; signals: Array<Pick<SignalScore, "id" | "brier" | "calledRight" | "averageError">> };
  /** Most confident and wrong first. */
  misses: Array<{ code: RaceCode; signal: SignalId; value: number; favoured: Party; winner: Party; margin: number | null }>;
  /** Ten price bins for signals that are probabilities. Bins with no race are left out. */
  calibration: Array<{ signal: SignalId; bins: Array<{ from: number; to: number; races: number; meanPrice: number; wonShare: number }> }>;
  races: RaceScore[];
}>;

/* ---------------------------------- GET /api/v1/field/2028 ---------------------------------- */

/** `polled`: in at least half of the recent national primary polls, and not on the admin's list. */
export type FieldStatus = "nominee" | "declared" | "exploratory" | "withdrawn" | "polled";
export interface FieldCandidate {
  /** Stable and URL-safe, from the name: "jane-q-doe". Links to a filled-in map use it. */
  key: string;
  name: string;
  party: Party;
  status: FieldStatus;
  /** The day the status took effect, YYYY-MM-DD. Null when not known, and always for `polled`. */
  statusDate: string | null;
  /** Two-letter code, or null when not given. */
  homeState: string | null;
  /** The announcement or filing. Null for `polled`. */
  sourceUrl: string | null;
}
/** Everyone who can be picked, by last name then first. People the admin marked "declined" are left out. */
export interface FieldData {
  cycle: 2028;
  candidates: FieldCandidate[];
  /** How many national primary polls the `polled` group was read from; null when polls could not be read. */
  polledFrom: { D: number | null; R: number | null };
}

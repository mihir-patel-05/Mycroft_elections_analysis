/**
 * The arithmetic of comparing two elections. Nothing here knows a party's name apart from which side of the minus sign
 * it's on: swap D and R in the input and every margin and swing changes sign, and nothing else.
 */

export interface Tally { d: number; r: number; o: number; total: number }
export type CompareStatus = 'compared' | 'boundaries-changed' | 'redrawn' | 'unopposed' | 'no-contest' | 'no-result';
export const COMPARE_STATUSES: readonly CompareStatus[] = ['compared', 'boundaries-changed', 'redrawn', 'unopposed', 'no-contest', 'no-result'];

export interface RaceCandidate {
  name: string;
  party: 'D' | 'R' | 'O';
  partyLabel: string;
  /** Null when the source gives no count. */
  votes: number | null;
  writeIn: boolean;
}

/** One race's result in one place: a whole state or district, or one county's share of the race. */
export interface RaceResult {
  placeId: string;
  state: string;
  /** "PA-07" or "GA-SEN". Null for president. */
  code: string | null;
  special: boolean;
  stage: 'general' | 'runoff';
  candidates: RaceCandidate[];
  /** Every vote cast, so it can be more than the candidates listed. Null when the source gives no count. */
  total: number | null;
  /** Still subject to certification. */
  provisional: boolean;
  /** The source's numbers for this race can't be used, and why. */
  unusable?: string;
  notes: string[];
}

/** Rounded for the wire. A margin too small to survive rounding is kept whole, so it never reads as a tie. */
export function roundPoints(value: number): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  return rounded === 0 ? value : rounded;
}

/**
 * Democratic share minus Republican share, in points of all votes cast. Null when there are no votes, or none for either
 * party: that race has no margin between them, and 0 would read as a tie.
 */
export function marginOf(tally: Tally | null): number | null {
  if (!tally || tally.total <= 0 || (tally.d === 0 && tally.r === 0)) return null;
  return ((tally.d - tally.r) / tally.total) * 100;
}

/** The later margin minus the earlier one. Positive is toward Democrats. */
export function swingOf(from: Tally | null, to: Tally | null): number | null {
  const [earlier, later] = [marginOf(from), marginOf(to)];
  return earlier === null || later === null ? null : later - earlier;
}

/**
 * The race that decided the seat: the runoff when there was one, and the regular election rather than a special one held
 * the same day. A special counts when it's the only race.
 */
export function decidingRace(races: RaceResult[]): RaceResult | undefined {
  const pick = (special: boolean) =>
    races.find((race) => race.special === special && race.stage === 'runoff') ?? races.find((race) => race.special === special && race.stage === 'general');
  return pick(false) ?? pick(true);
}

export interface Summary {
  tally: Tally | null;
  /**
   * `counted`: both major parties ran in every race here, so the margin says how people voted.
   * `unopposed`: in at least one race, only one of the two major parties ran, or neither did. The tally may still be known.
   * `no-result`: no usable number.
   */
  state: 'counted' | 'unopposed' | 'no-result';
  provisional: boolean;
}

const ran = (race: RaceResult, party: 'D' | 'R') => race.candidates.some((candidate) => candidate.party === party && !candidate.writeIn);
export const isUnopposed = (race: RaceResult) => race.candidates.filter((candidate) => !candidate.writeIn).length <= 1;

/** "No Democrat on the ballot", or null when both major parties ran. Neither is worded differently. */
export function missingParty(race: RaceResult): string | null {
  const [d, r] = [ran(race, 'D'), ran(race, 'R')];
  if (d && r) return null;
  return d ? 'No Republican on the ballot' : r ? 'No Democrat on the ballot' : 'No Democrat or Republican on the ballot';
}

function tallyOf(race: RaceResult): Tally | null {
  if (race.unusable || race.total === null || race.total <= 0) return null;
  const votes = (party: 'D' | 'R') => race.candidates.reduce((sum, candidate) => sum + (candidate.party === party ? candidate.votes ?? 0 : 0), 0);
  const [d, r] = [votes('D'), votes('R')];
  return { d, r, o: race.total - d - r, total: race.total };
}

/**
 * Adds up every race that had votes in one place: one race, the parts of a split county, or a state's House districts.
 *
 * A missing count makes the sum missing, never smaller. One race without a candidate from both major parties rules out the
 * whole place: its total is missing voters, so a swing would show who ran and not how anyone voted (Alabama's House vote
 * "moves" 39 points from 2024 to 2026 for that reason alone).
 */
export function summarize(races: RaceResult[]): Summary {
  const provisional = races.some((race) => race.provisional);
  const tallies = races.map(tallyOf);
  const uncounted = races.filter((_, i) => tallies[i] === null);
  const tally = races.length > 0 && uncounted.length === 0
    ? tallies.reduce<Tally>((sum, item) => ({ d: sum.d + item!.d, r: sum.r + item!.r, o: sum.o + item!.o, total: sum.total + item!.total }), { d: 0, r: 0, o: 0, total: 0 })
    : null;
  // A race with no count is "unopposed" only when that's why it has none.
  const unexplained = uncounted.some((race) => !isUnopposed(race) || race.unusable);
  if (races.length === 0 || unexplained) return { tally: null, state: 'no-result', provisional };
  return { tally, state: races.some((race) => missingParty(race) !== null) ? 'unopposed' : 'counted', provisional };
}

export interface PlaceChecks {
  /** House by district: can we vouch that the lines are the same? */
  sameLines: boolean;
  /** Counties: the county or its code isn't the same place in both years. */
  countyChanged: boolean;
  /** The office was on this state's ballot that year. */
  fromContest: boolean;
  toContest: boolean;
}

/** Why a place is or isn't compared. The order is the order of the table in specs/001-past-results/spec.md. */
export function compareStatus(from: Summary | undefined, to: Summary | undefined, checks: PlaceChecks): CompareStatus {
  if (!checks.sameLines) return 'redrawn';
  if (checks.countyChanged) return 'boundaries-changed';
  if (!checks.fromContest || !checks.toContest) return 'no-contest';
  const sides = [from?.state ?? 'no-result', to?.state ?? 'no-result'];
  if (sides.includes('no-result')) return 'no-result';
  return sides.includes('unopposed') ? 'unopposed' : 'compared';
}

export interface Comparison {
  from: Tally | null;
  to: Tally | null;
  marginFrom: number | null;
  marginTo: number | null;
  swing: number | null;
  status: CompareStatus;
  provisional: boolean;
}

/** One place in two elections. The swing is worked out from the votes, not from the two rounded margins. */
export function comparePlace(from: Summary | undefined, to: Summary | undefined, checks: PlaceChecks): Comparison {
  const tallies = { from: from?.tally ?? null, to: to?.tally ?? null };
  const [marginFrom, marginTo, change] = [marginOf(tallies.from), marginOf(tallies.to), swingOf(tallies.from, tallies.to)];
  const decided = compareStatus(from, to, checks);
  // Both parties ran, yet neither got a single vote here: there's no margin to move.
  const status = decided === 'compared' && change === null ? 'no-result' : decided;
  return {
    ...tallies,
    marginFrom: marginFrom === null ? null : roundPoints(marginFrom),
    marginTo: marginTo === null ? null : roundPoints(marginTo),
    swing: status === 'compared' && change !== null ? roundPoints(change) : null,
    status,
    provisional: Boolean(from?.provisional || to?.provisional),
  };
}

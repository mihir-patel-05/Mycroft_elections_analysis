/**
 * Where a race stands after election night (#136, docs/plans/lock-2026-record.md). Derived when the result is
 * read, never stored as a number:
 *
 * - a recorded certification, recount or contest (entered by an admin with the state's source) comes first;
 * - then the races that need their own words: unopposed, runoff, ranked choice;
 * - otherwise "still counting" until the race-level totals have stood still for 72 hours, then "no change since".
 *
 * civicAPI's share-counted estimate decides nothing here: after election night it reads 75% in states that
 * finished counting long ago.
 */
import { normalizedName } from '../../services/ballot/civicapi-ballot.js';
import type { FinalStatus, FinalStatusKind } from './contracts.js';

/** Totals unchanged for this long read "no change since" instead of "still counting". */
export const STABLE_AFTER_HOURS = 72;
/** States whose federal races are counted by ranked choice. */
export const RANKED_CHOICE_STATES = new Set(['AK', 'ME']);
/** States where the top two go to a runoff when nobody has more than half of the votes. */
export const MAJORITY_STATES = new Set(['GA', 'LA']);

export interface CertificationEventInput {
  type: 'UNOFFICIAL_RESULTS_PUBLISHED' | 'CANVASS_STARTED' | 'AUDIT_STARTED' | 'CERTIFIED' | 'RECOUNT_STARTED' | 'RECOUNT_COMPLETED' | 'CONTESTED' | 'CORRECTED';
  certification: 'UNOFFICIAL' | 'CANVASSING' | 'CERTIFIED' | 'RECOUNT' | 'CONTESTED';
  effectiveAt: Date;
  sourceUrl: string;
  notes: string | null;
}

/** An event with the admin entry that wrote it (an ingestion run; `undoes` in its metadata names the entry it undoes). */
export interface RecordedEvent extends CertificationEventInput {
  createdAt: Date;
  ingestionRun: { id: string; metadata: unknown } | null;
}

const undoneEntry = (event: RecordedEvent): string | null => {
  const metadata = event.ingestionRun?.metadata;
  const undoes = metadata && typeof metadata === 'object' && 'undoes' in metadata ? metadata.undoes : null;
  return typeof undoes === 'string' ? undoes : null;
};

/** One race's events still standing: an undone event and the undo itself stay in the table and are left out here. */
export function standingEvents<T extends RecordedEvent>(events: T[]): T[] {
  const undone = new Set(events.map(undoneEntry).filter((id) => id !== null));
  return events.filter((event) => undoneEntry(event) === null && !(event.ingestionRun && undone.has(event.ingestionRun.id)));
}

/** The event that says where one race stands: the latest date, and for the same date the latest entry. */
export function currentEvent<T extends RecordedEvent>(events: T[]): T | null {
  return standingEvents(events).reduce<T | null>((latest, event) => {
    if (!latest) return event;
    const later = event.effectiveAt.getTime() - latest.effectiveAt.getTime() || event.createdAt.getTime() - latest.createdAt.getTime();
    return later >= 0 ? event : latest;
  }, null);
}

/** What `isCertified` reads from a contest. */
export const certifiedSelect = {
  currentSnapshot: { select: { certification: true } },
  certificationEvents: { include: { ingestionRun: { select: { id: true, metadata: true } } } },
} as const;

/** True when a race's result is certified: only an admin's entry changes it then, never a feed or a sync. */
export function isCertified(contest: { currentSnapshot: { certification: string } | null; certificationEvents: RecordedEvent[] }): boolean {
  return contest.currentSnapshot?.certification === 'CERTIFIED' || currentEvent(contest.certificationEvents)?.certification === 'CERTIFIED';
}

/** The candidate with strictly the most votes, by normalized name, a candidate's party lines added together. Null when nobody leads. */
export function voteLeader(rows: Array<{ name: string; votes: number }>): { name: string; votes: number } | null {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(normalizedName(row.name), (totals.get(normalizedName(row.name)) ?? 0) + row.votes);
  const [first, second] = [...totals].sort((a, b) => b[1] - a[1]);
  return first && first[1] > (second?.[1] ?? 0) ? { name: first[0], votes: first[1] } : null;
}

/**
 * The normalized name of the candidate these votes alone elect, or null. The most votes do not decide a tie, a
 * ranked-choice race, a race that went to a runoff, or one without the majority its state asks for.
 */
export function electedOnVotes(race: { stateCode: string | null; hasAdvancedCall: boolean; hasFinalRound: boolean; totalVotes: number; votes: Array<{ name: string; votes: number }> }): string | null {
  if (!race.stateCode || RANKED_CHOICE_STATES.has(race.stateCode) || race.hasAdvancedCall || race.hasFinalRound) return null;
  const leader = voteLeader(race.votes);
  if (!leader || (MAJORITY_STATES.has(race.stateCode) && leader.votes * 2 <= race.totalVotes)) return null;
  return leader.name;
}

export interface FinalStatusInput {
  now: Date;
  stateCode: string | null;
  /** When the race-level totals last changed. */
  lastChangedAt: Date;
  /** The latest certification event for the contest, if any. */
  latestEvent: CertificationEventInput | null;
  deadline: { deadline: Date; sourceUrl: string } | null;
  /** Candidates on the ballot, write-ins left out. */
  ballotCandidates: number;
  hasWinnerCall: boolean;
  hasAdvancedCall: boolean;
  rankedChoiceFinalRound?: FinalStatus['rankedChoiceFinalRound'];
  /** The runoff's result, for a race that went to one. */
  runoff?: FinalStatus['runoff'];
  /** No votes were counted for an unopposed candidate (Florida prints none). */
  uncounted?: boolean;
}

const etDate = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
const day = (date: Date) => etDate.format(date);

/** Which status a recorded event sets, or null when the event does not settle the race's status. */
function eventStatus(event: CertificationEventInput): FinalStatusKind | null {
  if (event.certification === 'CERTIFIED') return 'CERTIFIED';
  if (event.certification === 'RECOUNT' || event.type === 'RECOUNT_STARTED') return 'RECOUNT';
  if (event.certification === 'CONTESTED' || event.type === 'CONTESTED') return 'CONTESTED';
  return null;
}

function certifiedLabel(input: FinalStatusInput, date: string, uncounted: boolean): string {
  if (uncounted) return `Unopposed · certified ${date}`;
  if (input.runoff) return `Certified ${date} · decided in a runoff`;
  if (input.hasAdvancedCall && !input.hasWinnerCall) return `First round certified ${date} · a runoff decides the seat`;
  if (input.stateCode && RANKED_CHOICE_STATES.has(input.stateCode) && !input.hasWinnerCall && !input.rankedChoiceFinalRound) {
    return `Certified ${date} · ranked-choice final round not recorded yet`;
  }
  return `Certified ${date}`;
}

export function deriveFinalStatus(input: FinalStatusInput): FinalStatus {
  const deadline = input.deadline
    ? { certificationDeadline: input.deadline.deadline.toISOString().slice(0, 10), certificationDeadlineSourceUrl: input.deadline.sourceUrl }
    : {};
  const base = { lastChangedAt: input.lastChangedAt.toISOString(), ...deadline, ...(input.rankedChoiceFinalRound ? { rankedChoiceFinalRound: input.rankedChoiceFinalRound } : {}), ...(input.runoff ? { runoff: input.runoff } : {}) };
  const fromEvent = input.latestEvent ? eventStatus(input.latestEvent) : null;
  if (input.latestEvent && fromEvent) {
    const event = input.latestEvent;
    // Nothing was counted, so the race keeps the status that shows "Unopposed" instead of 0 votes.
    const uncounted = fromEvent === 'CERTIFIED' && input.ballotCandidates <= 1 && Boolean(input.uncounted);
    const label = fromEvent === 'CERTIFIED' ? certifiedLabel(input, day(event.effectiveAt), uncounted)
      : fromEvent === 'RECOUNT' ? `Recount · since ${day(event.effectiveAt)}`
        : `Contested · since ${day(event.effectiveAt)}`;
    return {
      status: uncounted ? 'UNOPPOSED' : fromEvent, label, ...base,
      effectiveAt: event.effectiveAt.toISOString(), sourceUrl: event.sourceUrl,
      ...(event.notes?.trim() ? { notes: event.notes.trim().slice(0, 1000) } : {}),
    };
  }
  if (input.ballotCandidates <= 1) return { status: 'UNOPPOSED', label: 'Unopposed', ...base };
  if (input.hasAdvancedCall) return { status: 'RUNOFF', label: 'Runoff · the top two advance', ...base };
  if (input.stateCode && RANKED_CHOICE_STATES.has(input.stateCode) && (!input.hasWinnerCall || input.rankedChoiceFinalRound)) {
    return {
      status: 'RANKED_CHOICE',
      label: input.rankedChoiceFinalRound ? 'Ranked-choice final round · unofficial' : 'First-choice votes · ranked-choice count by the state',
      ...base,
    };
  }
  const stable = input.now.getTime() - input.lastChangedAt.getTime() >= STABLE_AFTER_HOURS * 3_600_000;
  return stable
    ? { status: 'STABLE', label: `Unofficial · no change since ${day(input.lastChangedAt)}`, ...base }
    : { status: 'COUNTING', label: `Unofficial · still counting · last change ${day(input.lastChangedAt)}`, ...base };
}

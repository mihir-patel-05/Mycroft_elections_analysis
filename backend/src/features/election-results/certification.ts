/**
 * What the admin certification screen reads and parses (#136, #153): each state's progress, deadline and totals.
 * No feed reports certification, so it is entered from each state's own pages; certification-entry.ts writes it.
 */
import type { PrismaClient } from '@prisma/client';
import { CIVICAPI_SOURCE_KEY } from '../../services/ballot/ballot-sync.js';
import { matchName } from '../../utils/person-name.js';
import { currentEvent } from './final-status.js';

export const CERTIFICATION_CYCLE = 2026;

/** What an admin can record, and the certification status each sets. */
export const RECORDABLE_EVENTS = {
  CERTIFIED: 'CERTIFIED',
  RECOUNT_STARTED: 'RECOUNT',
  // The recount is over; the race goes back to its count-based status until the state certifies again.
  RECOUNT_COMPLETED: 'CANVASSING',
  CONTESTED: 'CONTESTED',
  // The state amended its certified counts; the entry carries the new ones.
  CORRECTED: 'CERTIFIED',
} as const;
export type RecordableEvent = keyof typeof RECORDABLE_EVENTS;

export class CertificationInputError extends Error {}

const STATE = /^[A-Z]{2}$/;

export function httpUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new CertificationInputError('The source must be a full link to the state’s page (https://…)');
  }
  if (url.protocol !== 'https:') throw new CertificationInputError('The source must be an https:// link');
  // "https://sos.ga.gov@example.com" opens example.com, under a link readers take for the state's.
  if (url.username || url.password) throw new CertificationInputError('The source must not have a name or an @ before the site’s address');
  return url.toString();
}

export function stateCode(value: string): string {
  const code = value.trim().toUpperCase();
  if (!STATE.test(code)) throw new CertificationInputError('A state is a two-letter code (WV)');
  return code;
}

export async function civicSourceId(db: PrismaClient): Promise<string> {
  const source = await db.dataSource.findUnique({ where: { key: CIVICAPI_SOURCE_KEY }, select: { id: true } });
  if (!source) throw new CertificationInputError('No civicAPI source yet; run the ballot sync first');
  return source.id;
}

/** `GA-SEN`, `GA-13`; a state with one seat is `AK-00`. */
export const raceLabel = (contest: { office: string; districtCode: string | null }, code: string) =>
  contest.office === 'US_SENATE' ? `${code}-SEN` : `${code}-${contest.districtCode}`;

/** YYYY-MM-DD in Eastern time, which sorts as text. */
export const easternDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

/** A date the state acted, YYYY-MM-DD. It is stored as noon Eastern, so it reads as that day everywhere in the US. */
export function calendarDate(value: string): Date {
  const date = new Date(`${value}T17:00:00Z`);
  // The last check refuses days that do not exist, which Date rolls over (Nov 31 becomes Dec 1).
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new CertificationInputError('Enter the date as YYYY-MM-DD');
  return date;
}

export interface StateRow {
  state: string;
  races: number;
  certified: number;
  recount: number;
  contested: number;
  /** Races with no standing certification, by label. */
  uncertified: string[];
  /** Races that went to a runoff whose result is not recorded. */
  runoffs: string[];
  /** The legal deadline has passed and at least one race is not certified. */
  overdue: boolean;
  deadline: { deadline: string; sourceUrl: string; notes: string | null } | null;
  /** The latest state-wide or race event, newest first, for the admin list. */
  latest: { type: string; effectiveAt: string; sourceUrl: string; race: string } | null;
}

/** Every state with federal races this cycle, with what has been recorded for it. */
export async function certificationOverview(db: PrismaClient, now = new Date()): Promise<StateRow[]> {
  const sourceId = await civicSourceId(db);
  const contests = await db.contest.findMany({
    where: { sourceId, office: { in: ['US_SENATE', 'US_HOUSE'] }, electionEvent: { cycle: CERTIFICATION_CYCLE }, stateCode: { not: null } },
    select: {
      stateCode: true, office: true, districtCode: true,
      certificationEvents: { include: { ingestionRun: { select: { id: true, metadata: true } } } },
      raceCalls: { where: { retractedAt: null, kind: 'ADVANCED' }, select: { id: true }, take: 1 },
      rankedChoiceRounds: { select: { id: true }, take: 1 },
    },
    orderBy: [{ office: 'desc' }, { districtCode: 'asc' }],
  });
  const deadlines = new Map((await db.certificationDeadline.findMany({ where: { cycle: CERTIFICATION_CYCLE } })).map((row) => [row.stateCode, row]));
  const states = new Map<string, StateRow>();
  for (const contest of contests) {
    const code = contest.stateCode!;
    const row = states.get(code) ?? {
      state: code, races: 0, certified: 0, recount: 0, contested: 0, uncertified: [], runoffs: [], overdue: false, latest: null,
      deadline: deadlines.has(code) ? { deadline: deadlines.get(code)!.deadline.toISOString().slice(0, 10), sourceUrl: deadlines.get(code)!.sourceUrl, notes: deadlines.get(code)!.notes } : null,
    };
    row.races++;
    const event = currentEvent(contest.certificationEvents);
    if (event?.certification === 'CERTIFIED') row.certified++;
    else row.uncertified.push(raceLabel(contest, code));
    if (event?.certification === 'CONTESTED') row.contested++;
    if (contest.raceCalls.length > 0 && contest.rankedChoiceRounds.length === 0) row.runoffs.push(raceLabel(contest, code));
    if (event?.certification === 'RECOUNT') row.recount++;
    if (event && (!row.latest || event.effectiveAt.toISOString() > row.latest.effectiveAt)) {
      row.latest = { type: event.type, effectiveAt: event.effectiveAt.toISOString(), sourceUrl: event.sourceUrl, race: raceLabel(contest, code) };
    }
    states.set(code, row);
  }
  const today = easternDay.format(now);
  for (const row of states.values()) row.overdue = row.deadline !== null && row.deadline.deadline < today && row.uncertified.length > 0;
  return [...states.values()].sort((a, b) => a.state.localeCompare(b.state));
}

export interface DeadlineInput { state: string; deadline: string; sourceUrl: string; notes?: string | null }

/** Sets (or replaces) states' certification deadlines, each with its source: all of them, or none if one is wrong. */
export async function setDeadlines(db: PrismaClient, inputs: DeadlineInput[]): Promise<string[]> {
  const rows = inputs.map((input) => {
    const code = stateCode(input.state);
    const deadline = new Date(`${input.deadline}T00:00:00Z`);
    // The second check refuses days that do not exist, which Date rolls over (Nov 31 becomes Dec 1).
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.deadline) || Number.isNaN(deadline.getTime()) || deadline.toISOString().slice(0, 10) !== input.deadline) {
      throw new CertificationInputError(`${code}: the deadline is a date, YYYY-MM-DD`);
    }
    return { stateCode: code, data: { deadline, sourceUrl: httpUrl(input.sourceUrl), notes: input.notes?.trim() || null } };
  });
  const known = new Set((await db.contest.findMany({
    where: { sourceId: await civicSourceId(db), stateCode: { in: rows.map((row) => row.stateCode) }, electionEvent: { cycle: CERTIFICATION_CYCLE } }, select: { stateCode: true }, distinct: ['stateCode'],
  })).map((contest) => contest.stateCode));
  const unknown = rows.filter((row) => !known.has(row.stateCode));
  if (unknown.length > 0) throw new CertificationInputError(`No 2026 federal races in ${unknown.map((row) => row.stateCode).join(', ')}`);
  await db.$transaction(rows.map(({ stateCode: code, data }) => db.certificationDeadline.upsert({
    where: { cycle_stateCode: { cycle: CERTIFICATION_CYCLE, stateCode: code } },
    create: { cycle: CERTIFICATION_CYCLE, stateCode: code, ...data },
    update: data,
  })));
  return rows.map((row) => row.stateCode);
}

// A longer line is no count or deadline, and matching one takes time that grows with the square of its length.
const MAX_COUNT_LINE = 300;
const MAX_DEADLINE_LINE = 2100;

/** Deadlines pasted one per line: state, date and link, separated by tabs, commas or spaces. Anything after the link is a note. */
export function parseDeadlines(text: string): DeadlineInput[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line, index) => {
    const match = line.length > MAX_DEADLINE_LINE ? null : /^([A-Za-z]{2})[\s,]+(\d{4}-\d{2}-\d{2})[\s,]+(https?:\/\/[^\s]+?)(?:,?\s+(.*))?$/.exec(line);
    if (!match) throw new CertificationInputError(`Line ${index + 1}: write the state, the date and the link, like “WV, 2026-12-01, https://…”`);
    return { state: match[1], deadline: match[2], sourceUrl: match[3], notes: match[4] ?? null };
  });
}

/**
 * Certified counts pasted from a state's results: one line per candidate, ending in the votes, with the race in front
 * (`GA-13`) unless `race` says which one it is. A line for the total starts with "Total". Every line that cannot be
 * used is reported, so nothing pasted is dropped without saying so.
 */
export function parseCounts(text: string, races: Array<Pick<RaceTotals, 'race' | 'candidates'>>, race: string | null = null): {
  counts: Array<{ race: string; totalVotes: number | null; votes: Array<{ candidacyId: string; votes: number }> }>; problems: string[];
} {
  const counts = new Map<string, { race: string; totalVotes: number | null; votes: Array<{ candidacyId: string; votes: number }> }>();
  const problems: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/"([\d,]+)"/g, '$1').trim();
    if (!line) continue;
    if (line.length > MAX_COUNT_LINE) {
      problems.push(`“${line.slice(0, 40)}…”: too long to be one candidate’s count`);
      continue;
    }
    const inFront = /^([A-Za-z]{2})-(SEN|AL|\d{1,2})\b[\s,|:]*/i.exec(line);
    const district = inFront?.[2].toUpperCase();
    const label = inFront ? `${inFront[1].toUpperCase()}-${district === 'AL' ? '00' : district!.padStart(2, '0')}` : race;
    const target = races.find((item) => item.race === label);
    // A share printed after the votes ("123,456  50.4%") is dropped; the votes are the last whole number.
    const rest = (inFront ? line.slice(inFront[0].length) : line).replace(/[\s,|]*\d+(\.\d+)?\s*%\s*$/, '');
    const match = /^(.*?)[\s,|:]+(\d{1,3}(?:,\d{3})+|\d+)$/.exec(rest);
    if (!target) problems.push(`“${line}”: ${label ? `no race ${label} in this state` : 'which race? Start the line with it, like GA-13'}`);
    else if (!match) problems.push(`“${line}”: no vote count at the end`);
    else {
      const name = match[1].replace(/\s*\([^)]*\)\s*$/, '').trim();
      const votes = Number(match[2].replace(/,/g, ''));
      const entry = counts.get(target.race) ?? { race: target.race, totalVotes: null, votes: [] };
      counts.set(target.race, entry);
      const exact = target.candidates.filter((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
      const candidate = /^total\b/i.test(name) ? 'total' : exact.length === 1 ? exact[0] : matchName(name, target.candidates);
      if (candidate === 'total') entry.totalVotes = votes;
      else if (!candidate) problems.push(`“${line}”: ${name} does not match one candidate in ${target.race}. Write-ins and others belong in the total`);
      else if (entry.votes.some((row) => row.candidacyId === candidate.candidacyId)) problems.push(`“${line}”: ${candidate.name} is in the list twice`);
      else entry.votes.push({ candidacyId: candidate.candidacyId, votes });
    }
  }
  return { counts: [...counts.values()], problems };
}

export interface RaceTotals {
  race: string;
  contestId: string;
  lastChangedAt: string | null;
  totalVotes: number | null;
  counties: number;
  candidates: Array<{ candidacyId: string; name: string; party: string | null; votes: number }>;
  /** Candidates who advanced to a runoff. */
  advanced: string[];
  rankedChoice: Array<{ candidacyId: string; round: number; votes: number; isWinner: boolean }>;
}

/** Each race's current race-level totals in a state, to compare with the state's certified results. */
export async function stateTotals(db: PrismaClient, state: string): Promise<RaceTotals[]> {
  const code = stateCode(state);
  const sourceId = await civicSourceId(db);
  const contests = await db.contest.findMany({
    where: { sourceId, stateCode: code, office: { in: ['US_SENATE', 'US_HOUSE'] }, electionEvent: { cycle: CERTIFICATION_CYCLE } },
    orderBy: [{ office: 'desc' }, { districtCode: 'asc' }],
    select: {
      id: true, office: true, districtCode: true,
      candidacies: { select: { id: true, ballotName: true, person: { select: { displayName: true } }, party: { select: { name: true } } } },
      raceCalls: { where: { retractedAt: null, kind: 'ADVANCED' }, select: { candidacyId: true } },
      rankedChoiceRounds: { select: { candidacyId: true, round: true, votes: true, isWinner: true } },
      currentSnapshot: {
        select: {
          countChangedAt: true, publishedAt: true,
          candidateVotes: { where: { voteType: 'TOTAL', reportingUnit: { parentId: null } }, select: { candidacyId: true, votes: true } },
          contestMetrics: { select: { votesCounted: true, reportingUnit: { select: { parentId: true } } } },
        },
      },
    },
  });
  return contests.map((contest) => {
    const names = new Map(contest.candidacies.map((candidacy) => [candidacy.id, { name: candidacy.ballotName ?? candidacy.person.displayName, party: candidacy.party?.name ?? null }]));
    const snapshot = contest.currentSnapshot;
    const root = snapshot?.contestMetrics.find((metric) => metric.reportingUnit.parentId === null);
    return {
      race: raceLabel(contest, code),
      contestId: contest.id,
      lastChangedAt: (snapshot?.countChangedAt ?? snapshot?.publishedAt)?.toISOString() ?? null,
      totalVotes: root?.votesCounted === null || root?.votesCounted === undefined ? null : Number(root.votesCounted),
      counties: snapshot ? snapshot.contestMetrics.filter((metric) => metric.reportingUnit.parentId !== null).length : 0,
      candidates: (snapshot?.candidateVotes ?? [])
        .map((vote) => ({ candidacyId: vote.candidacyId, name: names.get(vote.candidacyId)?.name ?? 'Unknown', party: names.get(vote.candidacyId)?.party ?? null, votes: Number(vote.votes) }))
        .sort((a, b) => b.votes - a.votes),
      advanced: contest.raceCalls.map((call) => call.candidacyId),
      rankedChoice: contest.rankedChoiceRounds.map((row) => ({ candidacyId: row.candidacyId, round: row.round, votes: Number(row.votes), isWinner: row.isWinner })),
    };
  });
}

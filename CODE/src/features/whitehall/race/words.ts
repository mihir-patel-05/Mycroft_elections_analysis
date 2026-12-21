import type { LiveCandidate, LiveRace } from "@/features/war-room/results/liveResults";
import type { Party } from "../api/types";
import { dateEt, dateTimeEt, margin, points, votes } from "../format";
import type { ChipKind } from "../ui/parts";

/**
 * One race in words: its head, chips, certification record and what certification changed. Pure, and the same for
 * both parties: swap D and R in a race and every sentence swaps with it.
 */

/** Who held the seat going in. Null when unknown, or when the district was redrawn and so isn't the same seat. */
export interface Holder { party: string; name: string; vacant?: boolean }

export const partyOf = (party: string | null): Party => (party === "D" ? "D" : party === "R" ? "R" : "O");
export const partyWord = (candidate: Pick<LiveCandidate, "party" | "partyName">) =>
  candidate.party === "D" ? "Democratic" : candidate.party === "R" ? "Republican" : candidate.partyName ?? "No party";
export const pointsText = (value: number) => `${points(value)} ${points(value) === "1.0" ? "point" : "points"}`;

export interface CountRow { candidate: LiveCandidate; votes: number; pct: number; won: boolean }
/** `count` is the votes as counted; `runoff` and `final-round` replace it as the count that decided the seat. */
export interface Count { kind: "count" | "runoff" | "final-round"; rows: CountRow[]; total: number; sourceUrl: string | null; round: number | null }

/** The count that decided the seat: the runoff's when there was one, then a ranked-choice final round, then the count. */
export function decidingCount(race: LiveRace): Count {
  const byId = new Map(race.candidates.map((candidate) => [candidate.id, candidate]));
  const from = (kind: Count["kind"], results: Array<{ candidateId: string; votes: number; isWinner: boolean }>, sourceUrl: string, round: number | null): Count => {
    const total = results.reduce((sum, result) => sum + result.votes, 0);
    const rows = results.flatMap((result): CountRow[] => {
      const candidate = byId.get(result.candidateId);
      return candidate ? [{ candidate, votes: result.votes, pct: total ? (result.votes / total) * 100 : 0, won: result.isWinner }] : [];
    });
    return { kind, rows: rows.sort((a, b) => b.votes - a.votes), total, sourceUrl, round };
  };
  if (race.runoff) return from("runoff", race.runoff.results, race.runoff.sourceUrl, null);
  const final = race.finalStatus?.rankedChoiceFinalRound;
  if (final) return from("final-round", final.results, final.sourceUrl, final.round);
  const rows = race.candidates.map((candidate) => ({ candidate, votes: candidate.votes, pct: candidate.pct, won: candidate.call === "WINNER" }));
  return { kind: "count", rows, total: race.totalVotes, sourceUrl: null, round: null };
}

export const winnerOf = (count: Count) => count.rows.find((row) => row.won)?.candidate ?? null;

/** Democratic minus Republican in points of all votes when the top two are a Democrat and a Republican; null otherwise. */
export function partyMargin(count: Count): number | null {
  const [a, b] = count.rows;
  if (!a || !b || count.total <= 0) return null;
  const d = [a, b].find((row) => row.candidate.party === "D");
  const r = [a, b].find((row) => row.candidate.party === "R");
  return d && r ? ((d.votes - r.votes) / count.total) * 100 : null;
}

/** The first's lead over the second, in points of all votes. Null with fewer than two candidates or no votes. */
export function leadOf(count: Count): number | null {
  const [a, b] = count.rows;
  return a && b && count.total > 0 ? ((a.votes - b.votes) / count.total) * 100 : null;
}

/** "D+1.6", or "4.2 points" between two candidates of the same side. Null when there is no second candidate. */
export function marginText(count: Count): string | null {
  const between = partyMargin(count);
  if (between !== null) return margin(between);
  const lead = leadOf(count);
  return lead === null ? null : lead === 0 ? "Tie" : pointsText(lead);
}

export const isUnopposed = (race: LiveRace) =>
  race.finalStatus?.status === "UNOPPOSED" || race.candidates.filter((candidate) => !candidate.isWriteIn).length === 1;

/** The candidates sent to a runoff whose result we don't hold. Empty when there is no such runoff. */
export function awaitingRunoff(race: LiveRace): LiveCandidate[] {
  if (race.runoff || race.winner) return [];
  const advanced = race.calls.filter((call) => call.kind === "ADVANCED").map((call) => call.candidateId);
  const listed = race.candidates.filter((candidate) => advanced.includes(candidate.id));
  return listed.length || race.finalStatus?.status !== "RUNOFF" ? listed : race.candidates.slice(0, 2);
}

const sideLetter = (party: string | null) => (party === "D" || party === "R" ? party : "I");

/**
 * The race's result in one line: "Democratic hold, D+1.6" once it is called, who leads before that, and never a
 * winner from a first round that went to a runoff.
 */
export function headline(race: LiveRace | undefined, holder: Holder | null): string {
  if (!race) return "No result reported";
  const count = decidingCount(race);
  const winner = winnerOf(count);
  const runoff = awaitingRunoff(race);
  if (runoff.length) return `To a runoff between ${runoff.map((candidate) => candidate.name).join(" and ")}`;
  if (winner) {
    const verb = holder ? (sideLetter(holder.party) === sideLetter(winner.party) ? "hold" : "gain") : "win";
    const after = count.kind === "runoff" ? " in a runoff" : count.kind === "final-round" ? " after ranked-choice counting" : "";
    const how = isUnopposed(race) ? "unopposed" : marginText(count);
    return `${partyWord(winner)} ${verb}${after}${how ? `, ${how}` : ""}`;
  }
  if (isUnopposed(race)) return `${race.candidates[0]?.name ?? "One candidate"} ran unopposed`;
  const lead = leadOf(count);
  const [first] = count.rows;
  if (!first || first.votes === 0) return "No votes reported";
  if (lead === 0) return `Tied between ${count.rows[0].candidate.name} and ${count.rows[1].candidate.name}`;
  return `${first.candidate.name} leads by ${lead === null ? "an unknown margin" : pointsText(lead)}, not called`;
}

export interface ChipWord { kind: ChipKind; text: string }

/** When the state certified, from the certification record or the recorded status. Null when no date is held. */
export const certifiedAt = (race: LiveRace) =>
  race.certification?.certifiedAt ?? (race.finalStatus?.status === "CERTIFIED" ? race.finalStatus.effectiveAt ?? null : null);

/** The head's chips, in the order they matter. Certified is read from the certification state, not the status. */
export function chipsOf(race: LiveRace | undefined, { redrawn, special }: { redrawn: boolean; special: boolean }): ChipWord[] {
  const chips: ChipWord[] = [];
  if (race?.certified) {
    const at = certifiedAt(race);
    chips.push({ kind: "solid", text: at ? `Certified ${dateEt(at)}` : "Certified" });
  } else chips.push({ kind: "dot", text: race ? "Not certified" : "No result" });
  const call = race?.calls.find((item) => item.kind === "WINNER");
  if (call) chips.push({ kind: "solid", text: `Called by ${call.calledBy}, ${dateTimeEt(call.calledAt)}${call.calledAtIsSourceTime ? "" : " (first seen)"}` });
  else if (race && !race.runoff) chips.push({ kind: "hatch", text: "Not called" });
  const status = race?.finalStatus?.status;
  if (status === "RECOUNT") chips.push({ kind: "outline", text: "Recount" });
  if (status === "CONTESTED") chips.push({ kind: "outline", text: "Contested" });
  if (race?.runoff) chips.push({ kind: "outline", text: "Decided in a runoff" });
  else if (race && awaitingRunoff(race).length) chips.push({ kind: "outline", text: "To a runoff" });
  if (race && isUnopposed(race)) chips.push({ kind: "outline", text: "Unopposed" });
  if (status === "RANKED_CHOICE" || race?.finalStatus?.rankedChoiceFinalRound) chips.push({ kind: "outline", text: "Ranked choice" });
  if (special) chips.push({ kind: "outline", text: "Special election" });
  if (redrawn) chips.push({ kind: "outline", text: "Redrawn for 2026" });
  return chips;
}

export interface Step {
  key: string;
  /** An ISO time, a YYYY-MM-DD day, or null when not recorded. */
  when: string | null;
  what: string;
  detail?: string;
  sourceUrl?: string;
  /** Certification itself, marked out on the timeline. */
  certified?: boolean;
}

const etDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
/** An entered date is a day, not a moment: "2026-11-24", never a made-up noon. */
export const dayOf = (when: string | null | undefined) => (when ? (/^\d{4}-\d{2}-\d{2}$/.test(when) ? when : etDay.format(new Date(when))) : null);

/**
 * The certification record we hold, by day. Steps on the same day keep the order they happen in (the last unofficial
 * count, then certification). Nothing here is guessed: a step with no record is left out.
 */
export function certificationSteps(race: LiveRace): Step[] {
  const status = race.finalStatus;
  const record = race.certification;
  const steps: Step[] = [];
  if (record) steps.push({ key: "unofficial", when: record.lastUnofficial.asOf, what: "Last unofficial count", detail: `${votes(record.lastUnofficial.totalVotes)} votes` });
  else if (status) steps.push({ key: "unofficial", when: status.lastChangedAt, what: "Last change in the count", detail: `${votes(race.totalVotes)} votes` });
  if (race.certified) {
    steps.push({
      key: "certified", when: dayOf(certifiedAt(race)), what: race.runoff ? "Runoff result certified by the state" : "Certified by the state", certified: true,
      sourceUrl: race.runoff?.sourceUrl ?? record?.sourceUrl ?? status?.sourceUrl,
      detail: race.runoff ? "The runoff decided the seat; the first round stays as counted."
        : record?.countsFrom === "STATE" ? "Race totals entered from the state's certified results. County rows stay unofficial."
          : record ? "The state's certified totals match the count we hold." : undefined,
    });
  } else if (race.runoff) steps.push({ key: "runoff", when: null, what: "Runoff result recorded", sourceUrl: race.runoff.sourceUrl });
  if (status?.status === "RECOUNT" || status?.status === "CONTESTED") {
    steps.push({ key: "status", when: dayOf(status.effectiveAt), what: status.status === "RECOUNT" ? "Recount" : "Result contested", detail: status.notes, sourceUrl: status.sourceUrl });
  }
  if (status?.certificationDeadline) {
    steps.push({ key: "deadline", when: dayOf(status.certificationDeadline), what: "The state's deadline to certify", sourceUrl: status.certificationDeadlineSourceUrl });
  }
  // Undated steps go last. Array sort is stable, so steps on the same day keep the order above.
  const day = (step: Step) => dayOf(step.when);
  return steps.sort((a, b) => (day(a) === null ? (day(b) === null ? 0 : 1) : day(b) === null ? -1 : day(a)!.localeCompare(day(b)!)));
}

export interface ChangeRow { candidate: LiveCandidate | null; candidateId: string; before: number | null; after: number; change: number | null }
export interface CertifiedChange {
  rows: ChangeRow[];
  total: { before: number; after: number; change: number };
  /** Democratic minus Republican before and after, when the top two are a Democrat and a Republican. */
  margin: { before: number | null; after: number } | null;
  asOf: string;
  sourceUrl: string;
}

/** The last unofficial count beside the certified one. Null unless the API holds both. */
export function certifiedChange(race: LiveRace): CertifiedChange | null {
  const record = race.certification;
  if (!record) return null;
  const byId = new Map(race.candidates.map((candidate) => [candidate.id, candidate]));
  const rows = record.candidates
    .map((item): ChangeRow => ({ candidate: byId.get(item.candidateId) ?? null, candidateId: item.candidateId, before: item.lastUnofficialVotes, after: item.votes, change: item.change }))
    .sort((a, b) => b.after - a.after);
  const before = record.lastUnofficial.totalVotes;
  const after = before + record.totalChange;
  const [a, b] = rows;
  const d = [a, b].find((row) => row?.candidate?.party === "D");
  const r = [a, b].find((row) => row?.candidate?.party === "R");
  const between = d && r && after > 0 ? {
    before: d.before === null || r.before === null || before === 0 ? null : ((d.before - r.before) / before) * 100,
    after: ((d.after - r.after) / after) * 100,
  } : null;
  return { rows, total: { before, after, change: record.totalChange }, margin: between, asOf: record.lastUnofficial.asOf, sourceUrl: record.sourceUrl };
}

/** A signed whole number: "+12", "−3", "0". Null stays null. */
export const signed = (value: number | null) => (value === null ? null : value === 0 ? "0" : `${value > 0 ? "+" : "−"}${votes(Math.abs(value))}`);

import type { FavorabilitySeries, NationalEnvironment, NationalPoll, VoteHubTrend, VoteHubTrends } from "@/features/polls/nationalPolls";
import type { AverageStatus, PollsErrorCode } from "@/features/polls/polls";
import { asOfEt } from "../format";

/**
 * The words and shapes of the home page's national polls pane. No React, so they are tested directly. Two averages
 * appear there: ours (`polls-avg-v1`), from the API's `national`, and VoteHub's, from `trends`. They are worked out
 * differently, so each is always named and the two are never put in one number or one line.
 */

/** One question about one person: what the pane shows a card for. */
export interface NationalSeries {
  /** The key of VoteHub's average for the same question, for the trend line. */
  trendKey: string;
  title: string;
  /** The two answers, as column headings and in a sentence. */
  answers: [string, string];
  status: AverageStatus;
  windowDays: number;
  pollsterCount: number;
  newestEndDate: string | null;
  recent: NationalPoll[];
  first: number | null;
  second: number | null;
  net: number | null;
}

const FAVORABILITY_KEYS: Record<string, string> = { "Donald Trump": "trump_favorability", "JD Vance": "vance_favorability" };

export function seriesOf({ approval, favorability = [] }: NationalEnvironment): NationalSeries[] {
  return [
    { ...approval, trendKey: "trump_approval", title: `${approval.subject}, job approval`, answers: ["Approve", "Disapprove"], first: approval.approve, second: approval.disapprove },
    ...favorability.map((series: FavorabilitySeries): NationalSeries => ({
      ...series, trendKey: FAVORABILITY_KEYS[series.subject] ?? "", title: `${series.subject}, favorability`, answers: ["Favorable", "Unfavorable"], first: series.favorable, second: series.unfavorable,
    })),
  ];
}

/** "Net +3.1", "Net −20.4", "Net 0.0". */
export const netLabel = (net: number) => `Net ${net > 0 ? "+" : net < 0 ? "−" : ""}${Math.abs(net).toFixed(1)}`;

/** What our average rests on, or why there is none. Never a number in place of a missing one. */
export function averageNote(series: Pick<NationalSeries, "status" | "windowDays" | "pollsterCount" | "newestEndDate">): string {
  const newest = series.newestEndDate ? asOfEt(series.newestEndDate) : null;
  switch (series.status) {
    case "average": return `Our average of ${series.pollsterCount} pollsters over the last ${series.windowDays} days. The newest poll ended ${newest}.`;
    case "too_few": return `Only one pollster has a poll from the last ${series.windowDays} days, which is too few to average. Its numbers are in the table.`;
    case "stale": return `No poll ended in the last ${series.windowDays} days, so there is no current average. The newest ended ${newest}.`;
    default: return "No public polls of this yet.";
  }
}

/** Why the pane has nothing at all to show. */
export function unavailable(code: PollsErrorCode): string {
  return code === "DISABLED" ? "National polls are switched off on this site." : "National polls could not be loaded, so none are shown.";
}

/** Why there is no trend line. */
export function noTrend(code: PollsErrorCode | null): string {
  switch (code) {
    case null: return "VoteHub has no daily average of this that we hold, so there is no trend line.";
    case "DISABLED":
    case "NOT_CONFIGURED": return "No trend line: this site's polls database is not connected.";
    case "NOT_LOADED": return "The trend line has not been loaded yet. It comes with the next poll sync.";
    default: return "The trend line could not be loaded.";
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Syncs run every 3 hours; a day without one means VoteHub or our sync has stopped answering. */
export const isLate = (fetchedAt: string, now: number) => now - Date.parse(fetchedAt) > DAY_MS;

const time = (day: string) => Date.parse(`${day}T00:00:00Z`);
const pct = (value: number) => `${value.toFixed(1)}%`;

/** The whole line in words, for a reader who can't see it. */
export function trendDescription(series: Pick<NationalSeries, "title" | "answers">, points: VoteHubTrend["points"]): string {
  const [from, to] = [points[0], points[points.length - 1]];
  const line = (answer: string, index: 1 | 2) => {
    const values = points.map((point) => point[index]);
    return `${answer} went from ${pct(from[index])} to ${pct(to[index])}, between ${pct(Math.min(...values))} and ${pct(Math.max(...values))}`;
  };
  return `${series.title}: VoteHub's daily average, ${asOfEt(from[0])} to ${asOfEt(to[0])}. ${line(series.answers[0], 1)}. ${line(series.answers[1], 2)}.`;
}

/** The first day we hold of each month and the last day of all, newest first: the trend line as a table. */
export function monthly(points: VoteHubTrend["points"]): VoteHubTrend["points"] {
  const kept = points.filter(([day], index) => index === points.length - 1 || index === 0 || day.slice(0, 7) !== points[index - 1][0].slice(0, 7));
  return kept.reverse();
}

export interface Frame { left: number; right: number; top: number; bottom: number }

/** Tens that hold every value of every line given, so cards side by side share one scale. */
export function scaleOf(lines: Array<VoteHubTrend["points"]>): [number, number] {
  const values = lines.flat().flatMap(([, first, second]) => [first, second]);
  if (!values.length) return [0, 100];
  const [low, high] = [Math.floor(Math.min(...values) / 10) * 10, Math.ceil(Math.max(...values) / 10) * 10];
  return [low, Math.max(high, low + 10)];
}

/** The first and last day of all the lines given, so cards side by side share their dates too. */
export function spanOf(lines: Array<VoteHubTrend["points"]>): [string, string] {
  const days = lines.filter((line) => line.length).flatMap((line) => [line[0][0], line[line.length - 1][0]]).sort();
  return [days[0] ?? "", days[days.length - 1] ?? ""];
}

/** Both lines as SVG paths. A missing day breaks a line; it is never drawn across. */
export function trendChart(points: VoteHubTrend["points"], [low, high]: [number, number], span: [string, string], frame: Frame) {
  const [start, end] = [time(span[0]), time(span[1])];
  const x = (day: string) => (end === start ? frame.right : frame.left + ((time(day) - start) / (end - start)) * (frame.right - frame.left));
  const y = (value: number) => frame.bottom - ((value - low) / (high - low)) * (frame.bottom - frame.top);
  const path = (index: 1 | 2) => points.map((point, at) => {
    const joined = at > 0 && time(point[0]) - time(points[at - 1][0]) === DAY_MS;
    const next = points[at + 1];
    const alone = !joined && (!next || time(next[0]) - time(point[0]) !== DAY_MS);
    return `${joined ? "L" : "M"}${x(point[0]).toFixed(1)} ${y(point[index]).toFixed(1)}${alone ? "h0" : ""}`;
  }).join("");
  const grid = Array.from({ length: Math.round((high - low) / 10) + 1 }, (_, index) => ({ value: low + index * 10, y: y(low + index * 10) }));
  // January and July, with the year on each: enough to read a date off a small chart.
  const ticks = points.filter(([day], index) => /-(01|07)-01$/.test(day) && index > 0).map(([day]) => ({ day, x: x(day), label: `${day.slice(5, 7) === "01" ? "Jan" : "Jul"} ${day.slice(0, 4)}` }));
  const last = points[points.length - 1];
  return { first: path(1), second: path(2), grid, ticks, ends: [{ y: y(last[1]), value: last[1] }, { y: y(last[2]), value: last[2] }] as const };
}

export const trendOf = (trends: VoteHubTrends | undefined, key: string) => trends?.series.find((series) => series.key === key) ?? null;

/** The 2026 generic ballot is over: its last average, named as VoteHub's, or only when polling stopped. */
export function genericBallotLine(newestEndDate: string | null, trend: VoteHubTrend | null, marginOf: (value: number) => string): string {
  const last = trend?.points[trend.points.length - 1];
  const polls = newestEndDate ? `The newest poll ended ${asOfEt(newestEndDate)}.` : "We hold no polls of it.";
  if (!last) return `${polls} We hold no last average of it.`;
  const [day, dem, rep] = last;
  return `VoteHub's last average, on ${asOfEt(day)}: Democrats ${pct(dem)}, Republicans ${pct(rep)}, ${marginOf(Math.round((dem - rep) * 10) / 10)}. ${polls}`;
}

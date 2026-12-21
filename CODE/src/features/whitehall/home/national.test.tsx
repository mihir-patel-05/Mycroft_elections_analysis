import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { NationalEnvironment, NationalPoll, VoteHubTrend } from "@/features/polls/nationalPolls";
import { margin } from "../format";
import { averageNote, genericBallotLine, monthly, netLabel, noTrend, scaleOf, spanOf, trendChart, trendDescription, unavailable } from "./national";
import { NationalView, type TrendsRead } from "./NationalPane";

const NOW = Date.parse("2026-12-21T14:00:00Z");
// Invented polls and pollsters.
const poll = (id: string, answers: Record<string, number>, extra: Partial<NationalPoll> = {}): NationalPoll => ({
  id, pollster: `Pollster ${id}`, startDate: "2026-12-10", endDate: "2026-12-14", sampleSize: 1001, population: "RV", partisan: null, url: "https://example.org/poll", inAverage: true,
  answers: Object.entries(answers).map(([choice, pct]) => ({ choice, pct })), ...extra,
});
const base = { status: "average" as const, windowDays: 30, pollsterCount: 2, newestEndDate: "2026-12-14" };
const environment = (): NationalEnvironment => ({
  method: "polls-avg-v1", asOf: "2026-12-21", fetchedAt: "2026-12-21T12:20:00Z",
  approval: { ...base, subject: "Donald Trump", approve: 39, disapprove: 59, net: -20, recent: [poll("a", { Approve: 38, Disapprove: 60 }), poll("b", { Approve: 60, Disapprove: 38 }, { partisan: "REP", inAverage: false }), poll("c", { Approve: 30, Disapprove: 68 }, { partisan: "DEM", inAverage: false })] },
  favorability: [
    { ...base, subject: "Donald Trump", favorable: 50, unfavorable: 46.9, net: 3.1, recent: [poll("d", { Favorable: 50, Unfavorable: 47 })] },
    { ...base, status: "too_few", pollsterCount: 1, subject: "JD Vance", favorable: null, unfavorable: null, net: null, recent: [poll("e", { Favorable: 39, Unfavorable: 53 })] },
  ],
  genericBallot: { ...base, status: "stale", pollsterCount: 0, newestEndDate: "2026-11-02", dem: null, rep: null, margin: null, recent: [] },
  source: { name: "VoteHub", attribution: "Polls via VoteHub, licensed CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", homepageUrl: "https://votehub.com/polls/" },
});
const trend = (key: string, points: VoteHubTrend["points"]): VoteHubTrend => ({ key, measure: "approval", subject: "", answers: ["approve", "disapprove"], points });
const POINTS: VoteHubTrend["points"] = [["2025-01-21", 56, 39], ["2025-01-22", 51.5, 40], ["2025-02-01", 50, 43], ["2026-12-20", 36.9, 60.8]];
const loaded = (): TrendsRead => ({
  loading: false, error: null,
  data: { calculatedBy: "VoteHub", fetchedAt: "2026-12-21T12:20:00Z", source: environment().source, series: [trend("trump_approval", POINTS), trend("generic_ballot_2026", [["2026-11-03", 52.1, 43.3]])] },
});
/** The words a reader sees. Keeps only the text between tags, so no tag, whole or partial, is left; a block's end is a space. */
const words = (markup: string) => [...markup.matchAll(/<(\/?\w+)[^>]*>|[^<]+/g)]
  .map(([piece, tag]) => (tag ? (/^\/(p|div|h3|td|th|figcaption|summary|section)$/.test(tag) ? " " : "") : piece))
  .join("").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const text = (data: NationalEnvironment, trends: TrendsRead = loaded(), now = NOW) =>
  words(renderToStaticMarkup(<NationalView data={data} trends={trends} now={now} />));

describe("the national polls pane", () => {
  it("shows our average with what it rests on, and credits VoteHub", () => {
    const seen = text(environment());
    expect(seen).toContain("Net −20.0 39.0% approve, 59.0% disapprove");
    expect(seen).toContain("Net +3.1 50.0% favorable, 46.9% unfavorable");
    expect(seen).toContain("Our average of 2 pollsters over the last 30 days. The newest poll ended Dec 14, 2026.");
    expect(seen).toContain("Polls via VoteHub, licensed CC BY 4.0");
    expect(seen).toContain("Dec 10–14 · 1,001 RV");
  });
  it("names the trend line as VoteHub's wherever it appears", () => {
    const seen = text(environment());
    expect(seen).toContain("Trend: VoteHub's average, not ours");
    expect(seen).toContain("The trend lines are VoteHub's own average, worked out another way");
  });
  it("names either party's sponsor in the same words", () => {
    const seen = text(environment());
    expect(seen).toContain("Republican sponsor, not averaged");
    expect(seen).toContain("Democratic sponsor, not averaged");
  });
  it("shows no number, and why, without an average", () => {
    const data = environment();
    data.approval = { ...data.approval, status: "none", approve: null, disapprove: null, net: null, newestEndDate: null, recent: [] };
    data.favorability![0] = { ...data.favorability![0], status: "stale", favorable: null, unfavorable: null, net: null, newestEndDate: "2026-10-01" };
    const seen = text(data);
    expect(seen).toContain("No public polls of this yet.");
    expect(seen).toContain("No poll ended in the last 30 days, so there is no current average. The newest ended Oct 1, 2026.");
    expect(seen).toContain("Only one pollster has a poll from the last 30 days");
    expect(seen).not.toContain("Net");
  });
  it("still draws from an answer without favorability", () => {
    const { favorability: _dropped, ...older } = environment();
    expect(text(older)).toContain("Net −20.0");
  });
  it("says when VoteHub has stopped answering", () => {
    expect(text(environment())).not.toContain("has not been read since");
    expect(text(environment(), loaded(), NOW + 2 * 86_400_000)).toContain("VoteHub has not been read since Dec 21, 2026");
  });
  it("shows the generic ballot as over", () => {
    const seen = text(environment());
    expect(seen).toContain("2026 generic ballot Closed");
    expect(seen).toContain("VoteHub's last average, on Nov 3, 2026: Democrats 52.1%, Republicans 43.3%, D+8.8. The newest poll ended Nov 2, 2026.");
  });
  it("keeps the averages when there is no trend line, and says why", () => {
    const seen = text(environment(), { data: undefined, loading: false, error: "NOT_CONFIGURED" });
    expect(seen).toContain("Net −20.0");
    expect(seen).toContain("No trend line: this site's polls database is not connected.");
    expect(text(environment(), { data: undefined, loading: true, error: null })).toContain("Loading the trend line");
  });
  it("never predicts", () => expect(text(environment())).not.toMatch(/forecast|predict|likely to|chance|on track/i));
});

describe("the words", () => {
  it("gives every empty state its own", () => {
    const states = (["none", "stale", "too_few", "average"] as const).map((status) => averageNote({ ...base, status }));
    expect(new Set(states).size).toBe(4);
    const reasons = [null, "NOT_CONFIGURED", "NOT_LOADED", "UNAVAILABLE"] as const;
    expect(new Set(reasons.map(noTrend)).size).toBe(4);
    expect(unavailable("DISABLED")).not.toBe(unavailable("UNAVAILABLE"));
  });
  it("writes an even net as a number, not as missing", () => expect(netLabel(0)).toBe("Net 0.0"));
  it("reads the generic ballot the same way for either party, and without a last average", () => {
    expect(genericBallotLine(null, trend("g", [["2026-11-03", 43.3, 52.1]]), margin)).toContain("R+8.8. We hold no polls of it.");
    expect(genericBallotLine("2026-11-02", null, margin)).toBe("The newest poll ended Nov 2, 2026. We hold no last average of it.");
  });
  it("describes the whole line for a reader who can't see it", () => {
    expect(trendDescription({ title: "Donald Trump, job approval", answers: ["Approve", "Disapprove"] }, POINTS)).toBe(
      "Donald Trump, job approval: VoteHub's daily average, Jan 21, 2025 to Dec 20, 2026. Approve went from 56.0% to 36.9%, between 36.9% and 56.0%. Disapprove went from 39.0% to 60.8%, between 39.0% and 60.8%.",
    );
  });
});

describe("the trend chart", () => {
  const frame = { left: 0, right: 100, top: 0, bottom: 100 };
  it("breaks the line at a missing day instead of drawing across it", () => {
    const { first } = trendChart(POINTS, [30, 70], spanOf([POINTS]), frame);
    expect(first.match(/M/g)).toHaveLength(3);
    expect(first.match(/L/g)).toHaveLength(1);
    // A day on its own is still a dot.
    expect(first.match(/h0/g)).toHaveLength(2);
  });
  it("shares one scale of tens, and survives a single day", () => {
    expect(scaleOf([POINTS, [["2026-01-01", 28, 71]]])).toEqual([20, 80]);
    expect(scaleOf([[]])).toEqual([0, 100]);
    expect(spanOf([[], POINTS, [["2024-01-01", 28, 71]]])).toEqual(["2024-01-01", "2026-12-20"]);
    expect(trendChart([["2026-01-01", 40, 40]], [40, 50], ["2026-01-01", "2026-01-01"], frame).first).toBe("M100.0 100.0h0");
  });
  it("lists the first day of each month and the last day, newest first", () => {
    expect(monthly([...POINTS.slice(0, 3), ["2025-02-02", 49, 44], ["2025-02-03", 48, 45]]).map(([day]) => day)).toEqual(["2025-02-03", "2025-02-01", "2025-01-21"]);
  });
});

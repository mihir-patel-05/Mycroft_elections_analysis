import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { webLink } from "@/lib/webLink";
import type { FieldCandidate, FieldData, FieldStatus, Party, V1Meta } from "../api/types";
import { FORECAST_SOON } from "../forecast/ComingSoon";
import ForecastSoonScreen from "../screens/ForecastSoonScreen";
import Hub2028Screen from "../screens/Hub2028Screen";
import PrimariesScreen from "../screens/PrimariesScreen";
import { CALENDAR, countdown, daysBetween, ELECTION_DAY } from "./calendar";
import { fieldFeed, primaryPollsFeed } from "./feeds";
import { groupField, statusSince } from "./field";
import { getPrimaryPolls, polledPlaces, PrimaryPollsError, PRIMARY_POLLS_KEY, problemOf, seriesFor, type PrimaryPolls, type PrimarySeries } from "./primaryPolls";
import { SenateSeats } from "./SenateSeats";
import { SOON_SCREENS } from "./soon";

const FIELD_KEY = ["v1", "/field/2028", {}];
const person = (name: string, party: Party, status: FieldStatus, more: Partial<FieldCandidate> = {}): FieldCandidate =>
  ({ key: name.toLowerCase(), name, party, status, statusDate: null, homeState: null, sourceUrl: null, ...more });
const meta: V1Meta = { contractVersion: "1", generatedAt: "2027-03-01T15:00:00Z", sources: [], limitations: [], isMockData: true };
const field = (candidates: FieldCandidate[], polledFrom: FieldData["polledFrom"] = { D: 4, R: 4 }) => ({ data: { cycle: 2028, candidates, polledFrom } as FieldData, meta });
const series = (party: "D" | "R", state: string | null, answers = 2): PrimarySeries => ({
  party, state, total: 12,
  polls: [{ id: `${party}${state}`, pollster: "MOCK Polling", startDate: "2027-02-01", endDate: "2027-02-03", sampleSize: 800, population: "LV", partisan: null, url: null, answers: Array.from({ length: answers }, (_, index) => ({ choice: `Person ${index}`, pct: 20 - index })) }],
});
const polls = (list: PrimarySeries[]): PrimaryPolls => ({ cycle: 2028, series: list, syncedAt: "2027-02-04T12:00:00Z", attribution: { text: "Data from VoteHub", url: "https://votehub.com", licenseUrl: "https://creativecommons.org/licenses/by/4.0/" } });

/** What a reader sees on a screen, given cached answers or failures. A missing key is still loading. */
async function show(element: ReactElement, cache: Array<[unknown[], unknown]> = [], path = "/2028") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  for (const [key, value] of cache) {
    if (value instanceof Error) await client.prefetchQuery({ queryKey: key, queryFn: () => Promise.reject(value) });
    else client.setQueryData(key, value);
  }
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><StaticRouter location={path}>{element}</StaticRouter></QueryClientProvider>);
  return { html, text: html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, " ") };
}

describe("the calendar", () => {
  it("counts whole days to election day", () => {
    expect(countdown("2026-12-21")).toBe("687 days");
    expect(countdown("2028-11-06")).toBe("1 day");
    expect(countdown("2028-11-07")).toBe("Today");
    expect(countdown("2028-11-08")).toBeNull();
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });
  it("cites every date, and keeps the dated ones in order", () => {
    const dated = CALENDAR.filter((entry) => entry.date);
    expect(dated.every((entry) => entry.source?.url.startsWith("https://"))).toBe(true);
    expect(dated.map((entry) => entry.date)).toEqual(dated.map((entry) => entry.date).sort());
  });
  it("works out the dates the law sets by weekday", () => {
    const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
    expect(weekday(ELECTION_DAY)).toBe(2);
    expect(weekday("2028-12-19")).toBe(2);
    expect(weekday("2028-12-13")).toBe(3);
  });
});

describe("the field", () => {
  it("groups one party's people the same way for each party and keeps the API's order", () => {
    const people = [person("Able", "D", "withdrawn"), person("Baker", "D", "declared"), person("Clark", "D", "declared"), person("Dunn", "R", "polled")];
    expect(groupField(people, "D").map((group) => [group.title, group.people.map((item) => item.name)])).toEqual([["Declared", ["Baker", "Clark"]], ["Withdrawn", ["Able"]]]);
    expect(groupField(people, "R").map((group) => group.title)).toEqual(["Polled, not declared"]);
  });
  it("says when a date is not known, and follows only web links", () => {
    expect(statusSince(person("Able", "D", "declared"))).toBe("Date not known");
    expect(statusSince(person("Able", "D", "declared", { statusDate: "2027-03-04" }))).toBe("Mar 4, 2027");
    expect(statusSince(person("Able", "D", "polled"))).toBeNull();
    expect(webLink("javascript:alert(1)")).toBeNull();
    expect(webLink("https://fec.gov")).toBe("https://fec.gov");
  });
});

describe("primary polls", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(body), { status })));
  it("tells a missing route, a switched-off one, one still loading and a failure apart", async () => {
    expect([problemOf(404, undefined), problemOf(503, "NOT_CONFIGURED"), problemOf(503, "NOT_LOADED"), problemOf(500, undefined)]).toEqual(["missing", "off", "waiting", "failed"]);
    answer(404, {});
    await expect(getPrimaryPolls()).rejects.toMatchObject({ problem: "missing" });
    answer(200, { nothing: true });
    await expect(getPrimaryPolls()).rejects.toMatchObject({ problem: "failed" });
    answer(200, { data: polls([]) });
    await expect(getPrimaryPolls()).resolves.toMatchObject({ series: [] });
  });
  it("lists places national first, then by name", () => {
    const list = [series("D", "NH"), series("R", "CA"), series("D", null)];
    expect(polledPlaces(list)).toEqual([null, "CA", "NH"]);
    expect(seriesFor(list, "R", "NH")).toBeNull();
  });
});

describe("the primaries screen", () => {
  const people = field([person("Able", "D", "declared", { homeState: "OH", sourceUrl: "https://example.com/able" }), person("Dunn", "R", "exploratory")]);
  it("shows both parties, polls as reported, the credit, and no average", async () => {
    const { html, text } = await show(<PrimariesScreen />, [[FIELD_KEY, people], [PRIMARY_POLLS_KEY, polls([series("D", null, 9), series("R", null)])]]);
    expect(text).toContain("Able Date not known · Ohio");
    expect(html).toContain('href="https://example.com/able"');
    expect(text).toContain("Exploring a run 1");
    expect(text).toContain("The newest 1 of 12 polls, National");
    expect(text).toContain("3 more");
    expect(text).toContain("Data from VoteHub");
    expect(text).toContain("We do not average them.");
    expect(text).toContain("Not set yet");
    for (const path of ["/2028/map", "/2028/map?mode=dem", "/2028/map?mode=rep"]) expect(html).toContain(`href="${path}"`);
    expect(text).not.toMatch(/\b(leads|leading|ahead|favou?rite|likely to win)\b/i);
  });
  it("opens on the place in the link, and on national for one nobody has polled", async () => {
    const cache: Array<[unknown[], unknown]> = [[PRIMARY_POLLS_KEY, polls([series("D", "NH")])]];
    expect((await show(<PrimariesScreen />, cache, "/2028/primaries?place=NH")).text).toContain("No public Republican primary polls here yet.");
    expect((await show(<PrimariesScreen />, cache, "/2028/primaries?place=NH")).text).toContain("New Hampshire");
    expect((await show(<PrimariesScreen />, cache, "/2028/primaries?place=ZZ")).text).toContain("No public Democratic primary polls here yet.");
  });
  it("says so while loading, when a read fails, and when the server has no polls", async () => {
    expect((await show(<PrimariesScreen />)).text).toMatch(/Loading the field….*Loading primary polls…/);
    const failed = (await show(<PrimariesScreen />, [[FIELD_KEY, new Error("500")], [PRIMARY_POLLS_KEY, new PrimaryPollsError("failed")]])).text;
    expect(failed).toContain("Could not load the field.");
    expect(failed).toContain("Could not load primary polls.");
    expect((await show(<PrimariesScreen />, [[PRIMARY_POLLS_KEY, new PrimaryPollsError("missing")]])).text).toContain("This server does not have primary polls yet.");
  });
  it("says nobody is listed, and that polls could not be read, instead of leaving a gap", async () => {
    const { text } = await show(<PrimariesScreen />, [[FIELD_KEY, field([], { D: null, R: null })], [PRIMARY_POLLS_KEY, polls([])]]);
    expect(text.match(/Nobody is on this list yet\./g)).toHaveLength(2);
    expect(text).toContain("Polls could not be read for either party");
    expect(text).toContain("No public 2028 primary polls have been published yet.");
  });
});

describe("the hub", () => {
  it("shows the ballot, the field, the calendar, and the notice where a forecast would go", async () => {
    const { text } = await show(<Hub2028Screen />, [[FIELD_KEY, field([person("Able", "D", "declared"), person("Baker", "D", "declared")])]]);
    for (const part of ["538", "270 to win", "435", "Able, Baker", "Nobody is on this list yet.", "Republican convention, Houston", "Not set yet", FORECAST_SOON]) expect(text).toContain(part);
  });
  it("lists the Senate seats by who holds them, or says the list is not ready", async () => {
    expect((await show(<SenateSeats seats={{}} />)).text).toContain("not ready yet");
    const { text, html } = await show(<SenateSeats seats={{
      OH: { holder: "R", senator: "MOCK Senator One" },
      AZ: { holder: "D", senator: "MOCK Senator Two", retiring: { source: "https://example.com/two" }, special: true },
    }} />);
    expect(text).toMatch(/Held by Democrats: 1 1 not running again .*Arizona MOCK Senator Two Special election Not running Source/);
    expect(text).toMatch(/Held by Republicans: 1 No retirements recorded .*Ohio MOCK Senator One – No retirement recorded/);
    expect(html).toContain('href="https://example.com/two"');
  });
});

describe("the released-soon screens", () => {
  it("each say so in the agreed words, with no number of their own, and link to what works now", async () => {
    expect(SOON_SCREENS).toHaveLength(6);
    for (const screen of SOON_SCREENS) {
      const { html, text } = await show(<ForecastSoonScreen screen={screen} />);
      expect(text).toContain("Forecasting features will be released soon");
      expect(text).toContain(screen.title);
      expect(html).toContain('href="/2028/map"');
      expect(html).toContain('href="/2028/primaries"');
      expect(text).not.toMatch(/%|\d\.\d/);
    }
  });
});

describe("the 2028 status line", () => {
  it("words loading, failed, off and ready differently", () => {
    const read = { data: undefined, isError: false, error: null };
    expect(fieldFeed(read).text).toBe("loading");
    expect(fieldFeed({ ...read, isError: true }).text).toBe("could not be loaded");
    expect(fieldFeed({ ...read, data: field([]) }).text).toContain("no people listed");
    expect(primaryPollsFeed(read, false).text).toBe("not connected");
    expect(primaryPollsFeed({ ...read, isError: true, error: new PrimaryPollsError("waiting") }, true).text).toBe("not read yet");
    expect(primaryPollsFeed({ ...read, data: polls([]) }, true)).toMatchObject({ fresh: true });
  });
});

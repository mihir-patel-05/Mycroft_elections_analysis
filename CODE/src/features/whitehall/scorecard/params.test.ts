import { describe, expect, it } from "vitest";
import { dateTimeEt } from "../format";
import { CUTOFFS, DEFAULT_SORT, findCutoff, NO_FILTERS, patchParams, readParams, writeSort } from "./params";

const read = (query: string) => readParams(new URLSearchParams(query));

describe("scorecard address", () => {
  it("opens on 2026, the default cut-off, and alphabetical order", () => {
    expect(read("")).toEqual({ year: 2026, cutoff: null, race: null, sort: DEFAULT_SORT, office: null, state: null, result: null, text: "" });
  });
  it("reads a full link", () => {
    expect(read("year=2024&cutoff=2026-10-27T22:00:00Z&race=pa-7&sort=-poll-average.error&office=house&state=pa&result=kalshi-price:wrong&q=smith")).toEqual({
      year: 2024, cutoff: "2026-10-27T22:00:00Z", race: "PA-07", sort: { key: "poll-average.error", descending: true },
      office: "house", state: "PA", result: "kalshi-price:wrong", text: "smith",
    });
  });
  it("ignores what makes no sense", () => {
    expect(read("year=1999&cutoff=soon&race=ZZ-99&sort=-votes&office=president&state=constructor&result=best")).toEqual(read(""));
  });
  it("treats the default cut-off as no cut-off, however it is written", () => {
    expect(read("cutoff=2026-11-03T23:00:00.000Z").cutoff).toBeNull();
    expect(read("cutoff=2026-11-03T18:00:00-05:00").cutoff).toBeNull();
  });
  it("ignores a cut-off the API would refuse", () => {
    expect(read("cutoff=2026-11-04T05:00:00Z").cutoff).toBeNull();
    expect(read("cutoff=2026-09-30T00:00:00Z").cutoff).toBeNull();
    expect(read("cutoff=2026-10-15T22:00:00Z").cutoff).toBe("2026-10-15T22:00:00Z");
  });
  it("writes back what it read, and keeps the rest of the address", () => {
    const sort = { key: "kalshi-price.value", descending: true } as const;
    const next = patchParams(new URLSearchParams("keep=1&state=PA&q=x"), { ...NO_FILTERS, sort: writeSort(sort) });
    expect(next.toString()).toBe("keep=1&sort=-kalshi-price.value");
    expect(readParams(next).sort).toEqual(sort);
  });
});

describe("cut-offs", () => {
  it("are all 6:00 PM Eastern, on both sides of the clock change", () => {
    expect(CUTOFFS.map((item) => dateTimeEt(item.iso))).toEqual(["Nov 3, 6:00 PM ET", "Nov 2, 6:00 PM ET", "Oct 27, 6:00 PM ET", "Oct 20, 6:00 PM ET"]);
  });
  it("are found by moment, not by spelling", () => {
    expect(findCutoff("2026-11-03T23:00:00.000Z")).toBe(CUTOFFS[0]);
    expect(findCutoff("2026-10-15T22:00:00Z")).toBeNull();
  });
});

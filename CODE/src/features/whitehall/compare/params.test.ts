import { describe, expect, it } from "vitest";
import { DEFAULT_SORT, readParams, writeParams } from "./params";

const read = (query: string) => readParams(new URLSearchParams(query));

describe("the compare screen's address", () => {
  it("keeps every setting through a round trip", () => {
    const query = "from=2020-president&to=2024-president&geo=county&state=PA&place=42017&sort=-votes&pop=10000-50000&degree=-30&q=bucks&toward=D&x=income&layer=past";
    const params = read(query);
    expect(params).toMatchObject({
      from: "2020-president", to: "2024-president", geo: "county", state: "PA", place: "42017", text: "bucks", toward: "D", x: "medianIncome", layer: "past",
      sort: { key: "votes", descending: true },
      ranges: { population: { min: 10_000, max: 50_000 }, bachelors: { min: null, max: 30 } },
    });
    expect([...writeParams(new URLSearchParams(), params)].sort()).toEqual([...new URLSearchParams(query)].sort());
  });

  it("falls back on values that make no sense", () => {
    expect(read("geo=precinct&state=pa&place=GA-SEN&sort=-luck&pop=abc&toward=up&x=height")).toMatchObject({
      geo: null, state: null, place: null, sort: DEFAULT_SORT, ranges: {}, toward: null, x: "bachelors",
    });
  });

  it("leaves defaults out of the link and keeps what it doesn't own", () => {
    const next = writeParams(new URLSearchParams("sort=place&q=x&other=1"), { sort: DEFAULT_SORT, text: "", x: "bachelors", ranges: {} });
    expect(next.toString()).toBe("other=1");
  });
});

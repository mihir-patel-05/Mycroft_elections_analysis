import { describe, expect, it } from "vitest";
import type { CensusMapData } from "@/features/election-monitor/censusMap";
import { stateFipsToPostal } from "@/features/election-monitor/map/fips";
import type { SeatHolder } from "@/features/election-monitor/oddsMap";
import type { PastMeta, PresidentYear } from "@/features/election-monitor/pastResults";
import type { TariffExposure } from "@/features/war-room/costOfLiving/costOfLiving";
import type { Party } from "../api/types";
import { censusView, flipState, flipStyle, flipView, holderStyle, holderView, layerGap, leaderView, pastStyle, pastView, priceStyle, raceLine, resultsView, resultStyle, tariffView } from "./layers";
import type { PriceReading, RaceReading } from "./races";
import { placeName } from "./places";

const source = { name: "Test", url: null, asOf: null };
const name = (place: string) => placeName(place);
const reading = (more: Partial<RaceReading>): RaceReading => ({ stage: "leading", party: "D", runnerUp: "R", lead: 8, lines: ["100 votes"], ...more });
const other: Record<Party, Party> = { D: "R", R: "D", O: "O" };
const swapped = (item: RaceReading): RaceReading => ({ ...item, party: item.party ? other[item.party] : null, runnerUp: item.runnerUp ? other[item.runnerUp] : null });
const swapWords = (text: string) => text.replace(/Democratic|Republican/g, (word) => (word === "Democratic" ? "Republican" : "Democratic"));
const swapFill = (fill: string) => ({ dem: "rep", rep: "dem" })[fill] ?? (/^d\d/.test(fill) ? `r${fill[1]}` : /^r\d/.test(fill) ? `d${fill[1]}` : fill);

describe("which layer colours what", () => {
  it("matches the table in the prototype's README", () => {
    const shown = (geography: "state" | "district" | "county") => (["results", "leader", "holder", "flip", "past", "census", "tariff"] as const).filter((layer) => !layerGap(layer, geography));
    expect(shown("state")).toHaveLength(7);
    expect(shown("district")).toEqual(["results", "leader", "holder", "flip", "past", "census"]);
    expect(shown("county")).toEqual(["past", "census"]);
  });
});

describe("results", () => {
  it("is solid only once called, and hatched only while it isn't", () => {
    expect(resultStyle(reading({ stage: "called" }))).toEqual({ fill: "dem", pattern: "solid" });
    expect(resultStyle(reading({}))).toEqual({ fill: "dem", pattern: "hatch" });
    expect(resultStyle(reading({ stage: "waiting", party: null })).pattern).toBe("waiting");
    expect(resultStyle(reading({ stage: "open", party: null })).pattern).toBe("open");
    expect(resultStyle(reading({ stage: "missing", party: null })).pattern).toBe("missing");
  });

  it("gives a tie and a runoff to neither party", () => {
    expect(resultStyle(reading({ stage: "tied", party: null })).fill).toBe("ink");
    expect(resultStyle(reading({ note: "runoff" })).fill).toBe("ink");
  });

  it("treats the parties alike: swapping them swaps the colour and the word, and nothing else", () => {
    for (const stage of ["called", "leading"] as const) {
      for (const runnerUp of ["R", "D"] as const) {
        const item = reading({ stage, runnerUp, lead: 1.2 });
        expect(resultStyle(swapped(item))).toEqual({ ...resultStyle(item), fill: swapFill(resultStyle(item).fill) });
        expect(raceLine(swapped(item))).toBe(swapWords(raceLine(item)));
      }
    }
  });

  const view = resultsView({ geography: "state", readings: new Map([["MI-SEN", reading({ stage: "called" })]]), source, name });
  it("covers every Senate race, says which states have none, and counts the races with no result", () => {
    expect(view.styles.size).toBe(35);
    expect(view.fallback.pattern).toBe("none");
    expect(view.legend.find((entry) => entry.style.pattern === "missing")?.label).toBe("No result from the source (34)");
    expect(view.describe("CA").lines).toEqual(["No Senate race in 2026"]);
    expect(view.describe("MI")).toEqual({ title: "Michigan Senate", tag: "MI-SEN", lines: ["Democratic win by 8.0 points, called", "100 votes"] });
  });

  it("covers all 435 House seats, outlines the redrawn states, and leaves D.C. out", () => {
    const house = resultsView({ geography: "district", readings: new Map(), source, name });
    expect(house.styles.size).toBe(435);
    expect(house.redrawn).toBe(true);
    expect(house.describe("DC-00").lines[0]).toMatch(/no vote in Congress/);
  });
});

describe("market leader", () => {
  const priced = (party: Party | null, price: number, tied = false): PriceReading => ({ party, price, tied, line: "", at: null });
  it("steps at 75 and 90 cents, the same for both parties", () => {
    expect([0.74, 0.75, 0.89, 0.9].map((price) => priceStyle(priced("D", price)).fill)).toEqual(["d1", "d2", "d2", "d3"]);
    expect([0.74, 0.75, 0.89, 0.9].map((price) => priceStyle(priced("R", price)).fill)).toEqual(["r1", "r2", "r2", "r3"]);
  });
  it("keeps the same price apart from no price", () => {
    expect(priceStyle(priced(null, 0.5, true))).toEqual({ fill: "zero", pattern: "solid" });
    expect(priceStyle(undefined).pattern).toBe("missing");
    expect(priceStyle(priced(null, 0.2)).pattern).toBe("missing");
  });
  it("calls itself a price and not a forecast, and labels each state with it", () => {
    const view = leaderView({ geography: "state", prices: new Map([["MI-SEN", { ...priced("D", 0.723), line: "Democratic 72¢, Republican 29¢" }]]), source, name });
    expect(view.heading).toMatch(/market price.*not forecasts/);
    expect(view.tags?.get("MI")).toBe("72¢");
    expect(view.describe("MI").lines.slice(0, 2)).toEqual(["Market price favors Democrats at 72¢", "Democratic 72¢, Republican 29¢"]);
  });
});

describe("seat holder and flip watch", () => {
  const held: SeatHolder = { party: "R", name: "Someone" };
  it("uses a paler step for an open or vacant seat", () => {
    expect(holderStyle(held).fill).toBe("rep");
    expect(holderStyle({ ...held, retiring: true }).fill).toBe("r1");
    expect(holderStyle({ ...held, vacant: true }).fill).toBe("r1");
    expect(holderStyle(undefined).pattern).toBe("missing");
    expect(holderView({ geography: "district", holders: new Map(), source, name }).legend.at(-1)?.label).toBe("Holder not known (435)");
  });

  it("colours a flip by the party that gains, and hatches it until it is called", () => {
    const called = reading({ stage: "called" });
    expect(flipStyle(flipState("MI", called, held), called)).toEqual({ fill: "dem", pattern: "solid" });
    expect(flipStyle(flipState("MI", reading({}), held), reading({}))).toEqual({ fill: "dem", pattern: "hatch" });
  });

  it("greys a held seat, and edges it when the other party is within three points", () => {
    const safe = reading({ stage: "called", party: "R", runnerUp: "D" });
    const close = { ...safe, lead: 2.9 };
    expect(flipStyle(flipState("MI", safe, held), safe)).toEqual({ fill: "zero", pattern: "solid" });
    expect(flipStyle(flipState("MI", close, held), close).outline).toBe("ink");
    // Two candidates of the holder's party: close, but the seat was never at risk.
    const within = { ...close, runnerUp: "R" as const };
    expect(flipStyle(flipState("MI", within, held), within).outline).toBeUndefined();
  });

  it("does not compare a redrawn district, and counts it in the legend", () => {
    expect(flipState("CA-01", reading({}), held)).toBe("not-compared");
    expect(flipState("PA-07", reading({}), held)).toBe("flipping");
    const view = flipView({ geography: "district", readings: new Map(), holders: new Map(), source, name });
    expect(view.legend.some((entry) => /^Redrawn district, not compared \(\d+\)$/.test(entry.label))).toBe(true);
  });
});

describe("past results", () => {
  const meta = { generatedAt: "2026-10-14T00:00:00Z", countyNotes: { AK: "Alaska reports by state house district." }, offices: { president: { dataset: "Returns", doi: "https://doi.org/x" } } } as unknown as PastMeta;
  const data = { office: "president", year: 2024, candidates: { D: "A", R: "B" }, states: { PA: { votes: [50, 50, 0], others: [] }, OH: { votes: [40, 60, 0], others: [] } }, counties: { "42017": [49, 51, 0] } } as PresidentYear;
  it("steps at 5 and 15 points, and gives a tie to neither party", () => {
    const won = (margin: number) => pastStyle({ status: "ok", winner: { name: "A", party: "D", pct: 50 }, margin }).fill;
    expect([4.9, 5, 14.9, 15].map(won)).toEqual(["d1", "d2", "d2", "d3"]);
    expect(pastStyle({ status: "unopposed", winner: { name: "A", party: "D", pct: null } }).pattern).toBe("waiting");
    const view = pastView({ geography: "state", data, meta, name, stateOf: () => null });
    expect(view.styles.get("PA")?.fill).toBe("zero");
    expect(view.describe("PA").lines[0]).toBe("2024: tied");
    expect(view.styles.get("OH")?.fill).toBe("r3");
  });
  it("names the dataset a year came from, and draws no county for a year without them", () => {
    const earlier = { years: [1996], levels: ["state"], generatedAt: "2026-12-21T00:00:00Z", dataset: "State returns", doi: "https://doi.org/y", version: "1", attribution: "" };
    const both = { ...meta, offices: { ...meta.offices, president: { ...meta.offices.president, earlier } } } as PastMeta;
    const { counties: _none, ...states } = data;
    const old = { ...states, year: 1996 } as PresidentYear;
    expect(pastView({ geography: "state", data: old, meta: both, name, stateOf: () => null }).source).toMatchObject({ name: "MIT Election Data and Science Lab, State returns", url: "https://doi.org/y", asOf: "2026-12-21T00:00:00Z" });
    expect(pastView({ geography: "state", data, meta: both, name, stateOf: () => null }).source.url).toBe("https://doi.org/x");
    const byCounty = pastView({ geography: "county", data: old, meta: both, name, stateOf: () => "PA" });
    expect([byCounty.styles.size, byCounty.fallback.pattern]).toEqual([0, "missing"]);
  });
  it("says why Alaska has no county results", () => {
    const view = pastView({ geography: "county", data, meta, name, stateOf: () => "AK" });
    expect(view.fallback.pattern).toBe("missing");
    expect(view.describe("02020").lines).toEqual(["No 2024 result for this county", "Alaska reports by state house district."]);
  });
});

describe("the neutral layers", () => {
  it("puts about the same number of places in each Census shade", () => {
    const values = Object.fromEntries(Object.values(stateFipsToPostal).slice(0, 50).map((state, i) => [state, 10_000 + i * 1000]));
    const data = { level: "state", acsYear: 2024, congress: null, metric: { key: "median_household_income", label: "", kind: "median" }, values: { ...values, XX: null, PR: 1 }, lowReliability: [], nation: 1, source: { dataset: "ACS", fetchedAt: null } } as CensusMapData;
    const view = censusView({ geography: "state", data, name });
    const sizes = ["q1", "q2", "q3", "q4", "q5"].map((fill) => [...view.styles.values()].filter((style) => style.fill === fill).length);
    expect(sizes).toEqual([10, 10, 10, 10, 10]);
    expect(view.styles.has("XX")).toBe(false);
    // Puerto Rico is not drawn, so it is not in the scale.
    expect(view.legend[0].label).toMatch(/^\$10K to/);
    expect(view.describe("XX").lines[0]).toMatch(/no figure/);
  });
  it("bands the tariff score in fives and says what it is not", () => {
    const data = { method: { parts: [{ key: "partnerShare", label: "Imports from China, Mexico and Canada", unit: "% of imports", source: "" }] }, periods: { dieselChange: "2025-12-15 to 2026-12-14" }, states: [
      { state: "MI", score: 75, rank: 1, partsUsed: 4, parts: { partnerShare: { value: 77.72, percentile: 96, period: "2025" } } },
      { state: "HI", score: null, rank: null, partsUsed: 0, parts: {} },
    ] } as unknown as TariffExposure;
    const view = tariffView({ data, name });
    expect(view.styles.get("MI")?.fill).toBe("g4");
    expect(view.legend.map((entry) => entry.label).slice(0, 5)).toEqual(["0 to 20", "20 to 40", "40 to 60", "60 to 80", "80 to 100"]);
    expect(view.styles.get("HI")?.pattern).toBe("missing");
    expect(view.describe("MI").lines).toEqual(["Exposure score 75 of 100, ranked 1st of 1, most exposed first", "Imports from China, Mexico and Canada: 77.7% of imports"]);
    expect(view.source).toMatchObject({ asOf: "2026-12-14", note: expect.stringMatching(/newest figure;.*not what tariffs have cost/) });
  });
});

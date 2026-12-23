import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BASE_YEARS } from "@/features/simulator/useSimulatorParams";
import { datasetFor, describeResult, marginHistory, noCountiesNote, personName, presidentResult, winnerBin, type PastMeta, type PresidentSeries, type PresidentYear } from "./pastResults";

const read = <T,>(name: string): T => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../public/data/past-results/${name}.json`, import.meta.url)), "utf8"));
const meta = read<PastMeta>("meta");
const series = read<PresidentSeries>("president-series");
const president = meta.offices.president;

describe("presidential results before 2000", () => {
  it("are listed with their own dataset, and by state only", () => {
    expect(president.years.slice(0, 7)).toEqual([1976, 1980, 1984, 1988, 1992, 1996, 2000]);
    expect(president.countyYears).toEqual([2000, 2004, 2008, 2012, 2016, 2020, 2024]);
    expect(datasetFor(president, 1996).doi).toBe("https://doi.org/10.7910/DVN/42MVDX");
    expect(datasetFor(president, 2000).doi).toBe("https://doi.org/10.7910/DVN/VOQCHQ");
    for (const year of president.years) expect("counties" in read<PresidentYear>(`president-${year}`)).toBe(president.countyYears!.includes(year));
    expect(noCountiesNote(meta, 1996)).toBe("Our source has 1996 by state only. County results start in 2000.");
  });

  it("are never offered as a simulator baseline, which needs counties", () => {
    expect(BASE_YEARS.filter((year) => !president.countyYears!.includes(year))).toEqual([]);
  });

  it("line up with the margin series, for states and for counties", () => {
    const pa = marginHistory(series, "PA", null);
    const philadelphia = marginHistory(series, "PA", "42101");
    expect(pa.years).toHaveLength(13);
    for (const [{ years, margins }, votesIn] of [
      [pa, (year: PresidentYear) => year.states.PA.votes], [philadelphia, (year: PresidentYear) => year.counties!["42101"]],
    ] as const) {
      expect(margins).toHaveLength(years.length);
      years.forEach((year, i) => {
        const file = read<PresidentYear>(`president-${year}`);
        const { shares } = presidentResult(votesIn(file), file.candidates);
        expect(margins![i]).toBeCloseTo(shares!.d - shares!.r, 0);
      });
    }
    expect(marginHistory(series, null, null).margins).toBeUndefined();
  });

  it("keep initials in capitals", () => {
    expect(personName("GEORGE H.W. BUSH")).toBe("George H.W. Bush");
  });
});

describe("an exact tie", () => {
  const names = { D: "ANN ALDER", R: "BEN BIRCH" };
  it("has no winner, no party's colour, and says so", () => {
    const tie = presidentResult([500, 500, 20], names);
    expect(tie.winner).toBeUndefined();
    expect(tie.margin).toBe(0);
    expect(winnerBin(tie)).toBe("tie");
    expect(describeResult(tie, "president", 2024)).toEqual(["Exact tie: Ann Alder (D) and Ben Birch (R)"]);
  });
  it("is broken by one vote, the same way for each party", () => {
    expect(presidentResult([501, 500, 0], names).winner!.party).toBe("D");
    expect(presidentResult([500, 501, 0], names).winner!.party).toBe("R");
  });
});

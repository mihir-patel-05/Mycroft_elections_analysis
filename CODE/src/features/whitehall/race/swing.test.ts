import { describe, expect, it } from "vitest";
import type { LiveRace } from "@/features/war-room/results/liveResults";
import type { CompareRow } from "../api/types";
import { countSwing, raceCounties, swingPair, whyNoSwing } from "./swing";

const row = (place: string, name: string, swing: number | null, total: number, status: CompareRow["status"] = "compared"): CompareRow => ({
  place, name, state: "XX", from: null, to: { d: 0, r: 0, o: 0, total }, marginFrom: null, marginTo: null, swing, status, provisional: true, facts: null,
});
const rows = [row("01001", "Bravo County", 2.5, 1000), row("01003", "Alpha County", -1.2, 500), row("01005", "Charlie County", null, 300, "unopposed"), row("01007", "Delta County", 0.001, 200)];

describe("swing by county", () => {
  it("compares with 2024 president, which has county results", () => {
    expect(swingPair(true)).toEqual({ from: "2024-president", to: "2026-house" });
    expect(swingPair(false).to).toBe("2026-senate");
  });
  it("keeps a House race's own counties and marks the ones it shares", () => {
    const kept = raceCounties(rows, [{ fips: "01001", final: { total: 400 } }, { fips: "01003", final: { total: 500 } }], true);
    expect(kept.map((item) => [item.row.name, item.shared])).toEqual([["Alpha County", false], ["Bravo County", true]]);
    expect(raceCounties(rows, null, false)).toHaveLength(4);
  });
  it("counts each way, and a county left out apart from no change", () => {
    expect(countSwing(raceCounties(rows, null, false))).toEqual({ compared: 3, toward: { D: 1, R: 1, none: 1 }, left: 1 });
  });
  it("says why a race has none", () => {
    const race = (parties: string[]) => ({ candidates: parties.map((party) => ({ party, isWriteIn: false })) }) as unknown as LiveRace;
    expect(whyNoSwing(race(["D"]), null)).toMatch(/no Republican/);
    expect(whyNoSwing(race(["R"]), null)).toMatch(/no Democrat,/);
    expect(whyNoSwing(race(["D", "R"]), [])).toMatch(/No county votes/);
    expect(whyNoSwing(race(["D", "R"]), [{}])).toBeNull();
  });
});

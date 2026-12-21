import { describe, expect, it } from "vitest";
import { byId, election, ELECTIONS } from "./fixtures";
import { bestGeography, defaultComparison, electionGroups, geographyChoices, pairProblem } from "./pairs";

describe("pairs of elections", () => {
  it("opens on President 2020 to 2024 by county, or the newest pair for one office", () => {
    expect(defaultComparison(ELECTIONS)).toEqual({ from: "2020-president", to: "2024-president", geo: "county" });
    expect(defaultComparison([election("2018-senate", ["state"]), election("2022-senate", ["state"])])).toEqual({ from: "2018-senate", to: "2022-senate", geo: "state" });
    expect(defaultComparison([byId("2024-president")])).toBeNull();
  });

  it("offers states and explains the missing counties across 2000", () => {
    const [from, to] = [election("1996-president", ["state"]), byId("2024-president")];
    expect(bestGeography(from, to)).toBe("state");
    expect(geographyChoices(from, to).find((choice) => choice.geography === "county")).toEqual({ geography: "county", available: false, reason: "We hold no results by county for 1996 President." });
  });

  it("explains a pair it can't compare and says whether swapping helps", () => {
    expect(pairProblem(byId("2024-president"), byId("2020-president"))).toMatchObject({ fixable: true });
    expect(pairProblem(byId("2024-president"), byId("2024-president"))).toMatchObject({ fixable: false });
    expect(pairProblem(byId("2020-president"), byId("2024-president"))).toBeNull();
    // Two offices on the same day can be read either way round.
    expect(pairProblem(byId("2024-president"), byId("2024-house"))).toBeNull();
    expect(pairProblem(byId("2024-house"), byId("2024-president"))).toBeNull();
  });

  it("says which election is missing a kind of place", () => {
    const choices = geographyChoices(byId("2024-president"), byId("2026-house"));
    expect(choices.map((choice) => choice.available)).toEqual([false, false, true]);
    expect(choices[1].reason).toBe("We hold no results by House district for 2024 President.");
    expect(bestGeography(byId("2024-president"), byId("2026-house"))).toBe("county");
    expect(bestGeography(byId("2024-president"), byId("2024-house"))).toBeNull();
  });

  it("lists elections by office, newest first", () => {
    expect(electionGroups(ELECTIONS).map((group) => [group.office, group.elections[0].year])).toEqual([["president", 2024], ["house", 2026]]);
  });
});

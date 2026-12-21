import { describe, expect, it } from "vitest";
import { districtIds, findPlaces, placeIdFrom, STATES_AND_DISTRICTS } from "./finder";

const places = [...STATES_AND_DISTRICTS, { id: "42017", kind: "county" as const, name: "Bucks County", state: "PA" }];
const ids = (text: string) => findPlaces(places, text).map((entry) => entry.id);

describe("finding a place", () => {
  it("covers 50 states, DC and 435 districts", () => {
    expect(STATES_AND_DISTRICTS.filter((entry) => entry.kind === "state")).toHaveLength(51);
    expect(STATES_AND_DISTRICTS.filter((entry) => entry.kind === "district")).toHaveLength(435);
    expect(districtIds("AK")).toEqual(["AK-00"]);
    expect(districtIds("DC")).toEqual([]);
  });

  it("finds places by name, state and code", () => {
    expect(ids("bucks")).toEqual(["42017"]);
    expect(ids("bucks, pa")).toEqual(["42017"]);
    expect(ids("42017")).toEqual(["42017"]);
    expect(ids("pennsylvania")[0]).toBe("PA");
    expect(ids("PA-07")[0]).toBe("PA-07");
    expect(ids("pa 7")).toEqual(["PA-07"]);
    const counties = [["08121", "Washington County", "CO"], ["53001", "Adams County", "WA"], ["24043", "Washington County", "MD"]].map(([id, name, state]) => ({ id, name, state, kind: "county" as const }));
    expect(findPlaces(counties, "washington co").map((entry) => entry.id)).toEqual(["08121", "24043", "53001"]);
    expect(ids("")).toEqual([]);
    expect(ids("atlantis")).toEqual([]);
  });

  it("reads an address the way people type it", () => {
    expect(["pa-7", "PA", "ak-al", "42017", "GA-SEN", "nowhere"].map(placeIdFrom)).toEqual(["PA-07", "PA", "AK-00", "42017", null, null]);
  });
});

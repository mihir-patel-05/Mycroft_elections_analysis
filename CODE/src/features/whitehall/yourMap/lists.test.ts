import { describe, expect, it } from "vitest";
import type { FieldCandidate } from "../api/types";
import { mapFromText, mapText } from "./address";
import { brushesFor, nomineeName } from "./brushes";
import { ADDED_LIMIT, addPerson, everyoneFor, heldBy, peopleFor, putBack, removePerson } from "./lists";
import { nameProblem, samePerson, slugOf } from "./names";
import { clearMode, EMPTY_MAP, type YourMap } from "./picks";
import { savedSummary } from "./saved";

const person = (key: string, name: string, party: FieldCandidate["party"]): FieldCandidate =>
  ({ key, name, party, status: "declared", statusDate: null, homeState: null, sourceUrl: null });
const FIELD = [person("mock-alma-abbott", "Mock Alma Abbott", "D"), person("mock-ben-carter", "Mock Ben Carter", "R"), person("mock-cora-dale", "Mock Cora Dale", "D"), person("mock-eve-fox", "Mock Eve Fox", "O")];
const names = (map: YourMap, side: "D" | "R", field: FieldCandidate[] | null = FIELD) => peopleFor(map, field, side).map((item) => item.name);
function add(map: YourMap, side: "D" | "R", name: string) {
  const result = addPerson(map, FIELD, side, name);
  if ("problem" in result) throw new Error(result.problem);
  return result.map;
}
const problem = (map: YourMap, side: "D" | "R", name: string) => {
  const result = addPerson(map, FIELD, side, name);
  return "problem" in result ? result.problem : null;
};

describe("names", () => {
  it("makes the same key as the backend", () => {
    expect(["Jane Q. Doe", "J.D. Vance", "J. D. Vance", "JD Vance", "José O’Neil"].map(slugOf)).toEqual(["jane-q-doe", "jd-vance", "jd-vance", "jd-vance", "jose-oneil"]);
    expect(samePerson("Jane Q. Doe", "Jane Doe")).toBe(true);
    expect(samePerson("John Doe Jr.", "John Doe")).toBe(false);
  });
  it("lets names through and nothing else", () => {
    for (const name of ["Jane Doe", "José O’Neil-Díaz", "John Doe, Jr.", "Cher"]) expect(nameProblem(name)).toBeNull();
    for (const name of ["", "Doe, Jane", "<b>Jane</b>", "https://example.com/x", "李明", "...", "\u202eJane", "x".repeat(81)]) expect(nameProblem(name)).not.toBeNull();
  });
});

describe("a party's list", () => {
  it("adds people to one party only, after our own list", () => {
    const map = add(add(EMPTY_MAP, "D", "  Zed   Young "), "R", "Ann Bell");
    expect(names(map, "D")).toEqual(["Mock Alma Abbott", "Mock Cora Dale", "Zed Young"]);
    expect(names(map, "R")).toEqual(["Mock Ben Carter", "Ann Bell"]);
    expect(names(map, "D", null)).toEqual(["Zed Young"]);
  });
  it("refuses someone already on it, but not someone on the other party's", () => {
    expect(problem(EMPTY_MAP, "D", "mock cora dale")).toBe("Mock Cora Dale is already on this list.");
    const map = add(EMPTY_MAP, "D", "Zed Young");
    expect(problem(map, "D", "Zed Q. Young")).toBe("Zed Young is already on this list.");
    expect(problem(EMPTY_MAP, "R", "Mock Cora Dale")).toBeNull();
  });
  it("stops at the limit", () => {
    let map = EMPTY_MAP;
    for (let index = 0; index < ADDED_LIMIT; index++) map = add(map, "D", `Person Number${index}`);
    expect(problem(map, "D", "One More")).toContain(`up to ${ADDED_LIMIT}`);
    expect(problem(map, "R", "One More")).toBeNull();
  });
  it("removes people with their states and nomination, and leaves the other party's picks alone", () => {
    const start: YourMap = { ...EMPTY_MAP, dem: { IA: "mock-cora-dale", NH: "mock-alma-abbott" }, rep: { IA: "mock-cora-dale" }, nominees: { D: "mock-cora-dale", R: "mock-cora-dale" } };
    expect(heldBy(start, "D", "mock-cora-dale")).toEqual({ states: 1, nominee: true });
    const map = removePerson(start, FIELD, "D", "mock-cora-dale");
    expect(map).toMatchObject({ dem: { NH: "mock-alma-abbott" }, rep: { IA: "mock-cora-dale" }, nominees: { D: null, R: "mock-cora-dale" } });
    expect(map.dem).not.toHaveProperty("IA");
    expect(names(map, "D")).toEqual(["Mock Alma Abbott"]);
    expect(names(map, "R")).toEqual(names(start, "R"));
  });
  it("puts someone back, by button or by typing their name", () => {
    const map = removePerson(EMPTY_MAP, FIELD, "D", "mock-alma-abbott");
    expect(everyoneFor(map, FIELD, "D").filter((item) => item.removed).map((item) => item.name)).toEqual(["Mock Alma Abbott"]);
    expect(putBack(map, "D", "mock-alma-abbott")).toEqual(EMPTY_MAP);
    expect(addPerson(map, FIELD, "D", "Mock Alma Abbott")).toMatchObject({ back: true, map: EMPTY_MAP });
  });
  it("forgets an added person who is removed, and someone in the link nobody knows", () => {
    expect(removePerson(add(EMPTY_MAP, "D", "Zed Young"), FIELD, "D", "zed-young")).toEqual(EMPTY_MAP);
    expect(removePerson({ ...EMPTY_MAP, dem: { IA: "stranger" } }, FIELD, "D", "stranger")).toEqual(EMPTY_MAP);
  });
  it("shows an added person once if they later join our list, and can still remove them", () => {
    const map = add(EMPTY_MAP, "D", "Zed Young");
    const later = [...FIELD, person("zed-young", "Zed Young", "D")];
    expect(everyoneFor(map, later, "D").filter((item) => item.key === "zed-young")).toMatchObject([{ status: "declared" }]);
    expect(names(removePerson(map, later, "D", "zed-young"), "D", later)).not.toContain("Zed Young");
  });
  it("stays when the states are cleared", () => {
    expect(clearMode(add(EMPTY_MAP, "D", "Zed Young"), "dem").lists.D.added).toEqual(["Zed Young"]);
  });
});

describe("painting with a changed list", () => {
  it("offers added people and says they were added, on the nomination and the presidential map", () => {
    const map = add(EMPTY_MAP, "D", "Zed Young");
    expect(brushesFor("dem", map, FIELD).at(-1)).toMatchObject({ id: "zed-young", label: "Zed Young", note: "added to this map", tag: "ZY" });
    expect(brushesFor("rep", map, FIELD).map((brush) => brush.id)).toEqual(["mock-ben-carter"]);
    // Their name is in the link, so it shows even when our list did not load.
    expect(nomineeName(null, { ...map, nominees: { D: "zed-young", R: null } }, "D")).toBe("Zed Young");
  });
  it("keeps everyone's look when someone is taken off", () => {
    const look = (map: YourMap) => brushesFor("dem", map, FIELD).find((brush) => brush.id === "mock-cora-dale")?.style;
    const map = removePerson(EMPTY_MAP, FIELD, "D", "mock-alma-abbott");
    expect(brushesFor("dem", map, FIELD).map((brush) => brush.id)).toEqual(["mock-cora-dale"]);
    expect(look(map)).toEqual(look(EMPTY_MAP));
  });
});

describe("a list in the address", () => {
  it("comes back the same, accents and all", () => {
    const map = removePerson(add(add(EMPTY_MAP, "D", "José O’Neil"), "R", "J.D. Mock"), FIELD, "D", "mock-alma-abbott");
    expect(mapFromText(mapText(map))).toEqual(map);
    expect(savedSummary(mapText(map))).toBe("Changes to the candidate lists only");
  });
  it("drops junk, repeats and too many names", () => {
    expect(mapFromText("dadd=<b>x&dadd=Zed+Young&dadd=zed+young&dcut=a-b.A_B..a-b").lists.D).toEqual({ added: ["Zed Young"], removed: ["a-b"] });
    expect(mapFromText(Array.from({ length: 50 }, (_, index) => `radd=Person+N${index}`).join("&")).lists.R.added).toHaveLength(ADDED_LIMIT);
  });
  it("keeps someone on the list who still has a state or the nomination", () => {
    expect(mapFromText("dcut=a.b.c&dem=a_IA&dnom=b").lists.D.removed).toEqual(["c"]);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ELECTORAL_VOTES } from "@/features/simulator/electoralVotes";
import type { Outcome, Side } from "@/features/simulator/model";
import type { FieldCandidate } from "../api/types";
import { SENATE_NOT_UP_2028, SENATE_SEAT_NOTES, SENATE_SEATS_2028 } from "../seats2028";
import { isOldLink, mapFromText, mapText, readAddress, readMap, readMode, writeAddress, writeMap, writeMode } from "./address";
import { brushesFor, brushesOfResult, initials, nomineeName } from "./brushes";
import { countElectoral, countSenate, countStates, electoralVerdict, electoralWinner, isResult, isTie, leaders, picksFrom2024, senateMajority, senateVerdict } from "./count";
import { cameFromLink, readMine, rememberMine } from "./origin";
import { clearMode, EMPTY_MAP, paint, UNITS, unitVotes, type YourMap } from "./picks";
import { addSaved, readSaved, removeSaved, SAVED_LIMIT, savedSummary } from "./saved";
import { buildYourLayer, unitLabel } from "./yourMapLayer";

const person = (key: string, name: string, party: Side, status: FieldCandidate["status"] = "declared"): FieldCandidate =>
  ({ key, name, party, status, statusDate: null, homeState: null, sourceUrl: null });
const FIELD = [person("mock-alma-abbott", "Alma Abbott", "D"), person("mock-ben-carter", "Ben Carter", "R"), person("mock-cora-dale", "Cora Dale", "D", "polled"), person("mock-dina-evers", "Dina Evers", "R")];
const names = { D: null, R: null };
const everywhere = (pick: Outcome) => Object.fromEntries(UNITS.president.map((unit) => [unit, pick])) as Record<string, Outcome>;
const swap = <T extends string>(picks: Record<string, T>) => Object.fromEntries(Object.entries(picks).map(([unit, pick]) => [unit, pick === "D" ? "R" : pick === "R" ? "D" : pick]));
/** Picks from the front of the list until a party has exactly `target` electoral votes; the rest go the other way. */
function splitAt(target: number): Record<string, Outcome> {
  const reach = new Map<number, string[]>([[0, []]]);
  for (const unit of UNITS.president) for (const [sum, units] of [...reach]) if (!reach.has(sum + unitVotes(unit))) reach.set(sum + unitVotes(unit), [...units, unit]);
  const won = new Set(reach.get(target));
  return Object.fromEntries(UNITS.president.map((unit) => [unit, won.has(unit) ? "D" : "R"]));
}
const senate = (d: number, r: number) => Object.fromEntries(UNITS.senate.slice(0, d + r).map((unit, index) => [unit, index < d ? "D" : "R"])) as Record<string, Side>;

describe("the address", () => {
  const map: YourMap = {
    dem: { IA: "mock-alma-abbott", NH: "mock-cora-dale", DC: "mock-alma-abbott" }, rep: { SC: "mock-ben-carter" },
    president: { CA: "D", TX: "R", ME: "D", "ME-2": "R", "NE-2": "T" }, senate: { OH: "R", GA: "D" }, nominees: { D: "mock-cora-dale", R: "mock-ben-carter" }, lists: EMPTY_MAP.lists,
  };
  it("comes back the same", () => {
    expect(readMap(new URLSearchParams(writeMap(new URLSearchParams(), map).toString()))).toEqual(map);
    expect(mapText(EMPTY_MAP)).toBe("");
  });
  it("keeps the map behind the #, which is never sent to a server", () => {
    const written = writeAddress({ search: "?mode=senate&x=1", hash: "" }, map);
    expect(written).toEqual({ search: "mode=senate&x=1", hash: `#${mapText(map)}` });
    expect(readAddress(written)).toEqual(map);
    expect(writeAddress(written, EMPTY_MAP)).toEqual({ search: "mode=senate&x=1", hash: "" });
  });
  it("opens an old link that holds the map in its query string, and moves it", () => {
    const old = { search: `?mode=dem&${mapText(map)}`, hash: "" };
    expect(isOldLink(old)).toBe(true);
    expect(readAddress(old)).toEqual(map);
    const moved = writeAddress(old, readAddress(old));
    expect(moved).toEqual({ search: "mode=dem", hash: `#${mapText(map)}` });
    expect(isOldLink(moved)).toBe(false);
  });
  it("writes equal maps the same way, whatever order they were filled in", () => {
    const again = { ...map, president: Object.fromEntries(Object.entries(map.president).reverse()) };
    expect(mapText(again)).toBe(mapText(map));
  });
  it("is compact and needs no escaping", () => {
    const full = { ...map, dem: Object.fromEntries(UNITS.dem.map((unit) => [unit, "mock-alma-abbott"])), president: everywhere("D") };
    expect(mapText(full)).not.toContain("%");
    expect(mapText(full).length).toBeLessThan(400);
  });
  it("keeps other parameters and the mode", () => {
    expect(writeMap(new URLSearchParams("mode=senate&x=1&sen=D_OH"), EMPTY_MAP).toString()).toBe("mode=senate&x=1");
    expect(readMode(writeMode(new URLSearchParams(), "rep"))).toBe("rep");
    expect(readMode(new URLSearchParams("mode=house"))).toBe("president");
  });
  it("drops junk and keeps the rest", () => {
    const read = readMap(new URLSearchParams("pres=D_XXCAohTXME7.Z_FL.R._WA.R_CANY.__&sen=T_OH.D_CAGATX&dem=<b>_IA.UPPER_NH.-x_NV&rep=constructor&dnom=%27--&rnom="));
    expect(read.president).toEqual({ CA: "D", TX: "D", NY: "R" });
    // Texas has no seat up in 2028, and a Senate seat has no toss-up.
    expect(read.senate).toEqual({ CA: "D", GA: "D" });
    expect(read.dem).toEqual({});
    expect(read.nominees).toEqual({ D: null, R: null });
  });
  it("keeps a candidate we don't know", () => {
    const old = mapFromText("dem=someone-else_IANH&dnom=someone-else");
    expect(old.dem).toEqual({ IA: "someone-else", NH: "someone-else" });
    const stranger = brushesFor("dem", old, FIELD).find((brush) => brush.id === "someone-else");
    expect(stranger).toMatchObject({ unknown: true, label: "Unknown candidate (someone-else)", tag: "?" });
    expect(nomineeName(FIELD, old, "D")).toBe("Unknown candidate (someone-else)");
    expect(unitLabel(old, "dem", "IA", brushesFor("dem", old, FIELD))).toBe("Iowa: Unknown candidate (someone-else)");
    // Before the list has loaded, nobody is called unknown.
    expect(nomineeName(null, old, "D")).toBe("Candidate (someone-else)");
  });
});

describe("painting", () => {
  it("paints, clears with a second stroke, erases, and ignores places not on the map", () => {
    const one = paint(EMPTY_MAP, "president", "OH", "D");
    expect(one.president).toEqual({ OH: "D" });
    expect(paint(one, "president", "OH", "D").president).toEqual({});
    expect(paint(one, "president", "OH", "R").president).toEqual({ OH: "R" });
    expect(paint(one, "president", "OH", null).president).toEqual({});
    expect(paint(one, "senate", "TX", "D")).toBe(one);
    expect(clearMode({ ...one, dem: { IA: "x" } }, "president")).toEqual({ ...EMPTY_MAP, dem: { IA: "x" } });
  });
});

describe("the electoral count", () => {
  it("covers 538 votes in 56 places", () => {
    expect(UNITS.president).toHaveLength(56);
    expect(UNITS.president.reduce((sum, unit) => sum + unitVotes(unit), 0)).toBe(538);
    expect(countElectoral({})).toEqual({ D: 0, R: 0, T: 0, open: 538 });
  });
  it("gives Maine's and Nebraska's districts to their state's winner until they are called", () => {
    expect(countElectoral({ ME: "D", NE: "R" })).toMatchObject({ D: ELECTORAL_VOTES.ME, R: ELECTORAL_VOTES.NE });
    expect(countElectoral({ ME: "D", "ME-2": "R" })).toMatchObject({ D: 3, R: 1 });
    expect(countElectoral({ "NE-2": "D" })).toMatchObject({ D: 1, R: 0, open: 537 });
    expect(unitLabel({ ...EMPTY_MAP, president: { ME: "D" } }, "president", "ME-1", brushesFor("president", EMPTY_MAP, FIELD))).toBe("Maine's 1st district, 1 electoral vote: Democratic nominee, following Maine");
  });
  it("needs 270, and a 269 to 269 tie elects nobody", () => {
    expect(electoralWinner(countElectoral(splitAt(270)))).toBe("D");
    const tie = countElectoral(splitAt(269));
    expect(tie).toMatchObject({ D: 269, R: 269 });
    expect(isTie(tie)).toBe(true);
    expect(electoralWinner(tie)).toBeNull();
    expect(electoralVerdict(tie, names)).toContain("House of Representatives");
    expect(electoralVerdict(countElectoral({ CA: "T" }), names)).toBe("Nobody has 270 on your map yet. 538 electoral votes are toss-ups or not called.");
  });
  it("treats the parties alike", () => {
    const picks = splitAt(300);
    const one = countElectoral(picks), other = countElectoral(swap(picks) as Record<string, Outcome>);
    expect([other.D, other.R]).toEqual([one.R, one.D]);
    expect(electoralVerdict(other, names)).toBe(electoralVerdict(one, names).replace("Democratic", "Republican"));
  });
  it("starts from the real 2024 result", () => {
    const data = JSON.parse(readFileSync("public/data/past-results/president-2024.json", "utf8"));
    expect(countElectoral(picksFrom2024(data))).toEqual({ D: 226, R: 312, T: 0, open: 0 });
  });
});

describe("the Senate", () => {
  it("has 35 seats up, 65 not, and only Tennessee's is special", () => {
    const seats = Object.entries(SENATE_SEATS_2028);
    expect(seats).toHaveLength(35);
    expect(seats.length + SENATE_NOT_UP_2028.D + SENATE_NOT_UP_2028.R).toBe(100);
    const held = (side: Side) => seats.filter(([, seat]) => seat.holder === side).length + SENATE_NOT_UP_2028[side];
    expect([held("D"), held("R")]).toEqual([56, 44]);
    expect(seats.filter(([, seat]) => seat.special).map(([state]) => state)).toEqual(["TN"]);
    expect(Object.keys(SENATE_SEAT_NOTES).every((state) => state in SENATE_SEATS_2028)).toBe(true);
  });
  it("counts to a majority with the seats not up", () => {
    expect(countSenate({})).toEqual({ D: 40, R: 25, called: 0, open: 35 });
    expect(senateMajority(countSenate(senate(11, 0)), null)).toBe("D");
    expect(senateMajority(countSenate(senate(10, 0)), null)).toBeNull();
    expect(senateMajority(countSenate(senate(0, 26)), null)).toBe("R");
  });
  it("leaves 50–50 to the vice president, or undecided", () => {
    const level = countSenate(senate(10, 25));
    expect(level).toMatchObject({ D: 50, R: 50, open: 0 });
    expect(senateMajority(level, null)).toBeNull();
    expect(senateVerdict(level, null)).toContain("undecided");
    for (const side of ["D", "R"] as const) expect(senateMajority(level, side)).toBe(side);
    expect(senateVerdict(level, "D")).toBe(senateVerdict(level, "R").replace("Republicans", "Democrats"));
  });
  it("treats the parties alike", () => {
    const even = { D: 30, R: 30 };
    const picks = senate(22, 13);
    const one = countSenate(picks, even), other = countSenate(swap(picks) as Record<string, Side>, even);
    expect([other.D, other.R]).toEqual([one.R, one.D]);
    expect([senateMajority(one, null), senateMajority(other, null)]).toEqual(["D", "R"]);
  });
});

describe("nominations", () => {
  it("lists a party's own people in the list's order, and says who has not declared", () => {
    const brushes = brushesFor("dem", EMPTY_MAP, FIELD);
    expect(brushes.map((brush) => [brush.label, brush.note, brush.tag])).toEqual([["Alma Abbott", "declared", "AA"], ["Cora Dale", "polled, not declared", "CD"]]);
    expect(brushesFor("rep", EMPTY_MAP, FIELD).map((brush) => brush.label)).toEqual(["Ben Carter", "Dina Evers"]);
  });
  it("has nothing to paint with when nobody has been added", () => {
    expect(brushesFor("dem", EMPTY_MAP, [])).toEqual([]);
    expect(brushesFor("president", EMPTY_MAP, []).map((brush) => brush.label)).toEqual(["Democratic nominee", "Republican nominee", "Toss-up"]);
  });
  it("gives everyone different letters", () => {
    expect(initials(["Jane Doe", "John Dale", "Al Roe Jr.", "Cher"])).toEqual(["JDo", "JDa", "AR", "C"]);
    expect(initials(["Jane Doe", "John Doe"])).toEqual(["JD1", "JD2"]);
  });
  it("counts states and finds who leads, keeping ties", () => {
    const won = countStates({ IA: "b", NH: "a", NV: "b", SC: "a", TX: "zz" }, ["a", "b"]);
    expect(won).toEqual([{ key: "a", states: 2 }, { key: "b", states: 2 }, { key: "zz", states: 1 }]);
    expect(leaders(won)).toEqual(["a", "b"]);
    expect(leaders([])).toEqual([]);
  });
});

describe("the 2024 result", () => {
  const data = JSON.parse(readFileSync("public/data/past-results/president-2024.json", "utf8"));
  const result = picksFrom2024(data);
  const source = { name: "MIT", url: null, asOf: "2026-02-25", note: null };
  it("is only a map with no 2028 nominee, so a link can't rename who ran", () => {
    expect(isResult({ ...EMPTY_MAP, president: result }, result)).toBe(true);
    expect(isResult(EMPTY_MAP, result)).toBe(false);
    expect(isResult({ ...EMPTY_MAP, president: result }, null)).toBe(false);
    const renamed = mapFromText(`${mapText({ ...EMPTY_MAP, president: result })}&radd=Pat+Invented&rnom=pat-invented`);
    expect(nomineeName(FIELD, renamed, "R")).toBe("Pat Invented");
    expect(isResult(renamed, result)).toBe(false);
  });
  it("names the candidates who ran", () => {
    const map = { ...EMPTY_MAP, president: result };
    const view = buildYourLayer(map, "president", brushesOfResult(brushesFor("president", map, FIELD), data.candidates), "2026-12-21", source).views.state!;
    expect(view.heading).toBe("The actual 2024 result, to start from");
    expect(view.legend.slice(0, 2).map((item) => item.label)).toEqual(["Kamala D Harris (D)", "Donald J Trump (R)"]);
    expect(view.describe("OH").lines).toContain("2024 result: Donald J Trump.");
  });
});

describe("the map layer", () => {
  it("says in words and letters what the colour says", () => {
    const map = mapFromText("sen=R_OH");
    const view = buildYourLayer(map, "senate", brushesFor("senate", map, FIELD), "2026-12-21").views.state!;
    expect(view.styles.get("OH")).toEqual({ fill: "rep", pattern: "solid" });
    expect(view.styles.get("GA")?.pattern).toBe("missing");
    expect(view.styles.has("TX")).toBe(false);
    expect(view.tags?.get("OH")).toBe("R");
    expect(view.describe("OH").lines).toEqual(["Sherrod Brown's seat, held by a Democrat.", "Your pick: Republican wins."]);
    expect(view.describe("TX").lines).toEqual(["No Senate seat up in 2028."]);
  });
});

describe("where a map came from", () => {
  const link = "dadd=Someone+Else&pres=D_CA";
  it("says a map came from a link unless it was made in this tab or is saved here", () => {
    expect(cameFromLink(link, null, [])).toBe(true);
    expect(cameFromLink(link, "pres=D_CA", [])).toBe(true);
    expect(cameFromLink(link, link, [])).toBe(false);
    expect(cameFromLink(link, null, [{ savedAt: "2026-12-01T00:00:00.000Z", map: link }])).toBe(false);
    expect(cameFromLink("", null, [])).toBe(false);
  });
  it("remembers this tab's own map, with or without storage", () => {
    const kept = new Map<string, string>();
    const store = () => ({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    rememberMine("pres=D_CA", store);
    expect(readMine(store)).toBe("pres=D_CA");
    const blocked = () => { throw new Error("blocked"); };
    rememberMine("sen=R_OH", blocked);
    expect(readMine(blocked)).toBe("sen=R_OH");
  });
});

describe("saved maps", () => {
  const memory = () => {
    const kept = new Map<string, string>();
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  };
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 21, 12, minute));
  it("saves with a date, newest first, and deletes", () => {
    const store = memory();
    expect(addSaved("pres=D_CA", at(1), store)).toBe("saved");
    expect(addSaved("sen=R_OH", at(2), store)).toBe("saved");
    expect(readSaved(store).map((item) => item.map)).toEqual(["sen=R_OH", "pres=D_CA"]);
    expect(removeSaved(at(1).toISOString(), store)).toBe(true);
    expect(readSaved(store)).toEqual([{ savedAt: at(2).toISOString(), map: "sen=R_OH" }]);
    expect(savedSummary("sen=R_OH")).toBe("1 Senate seat");
  });
  it("says it is full instead of dropping the oldest", () => {
    const store = memory();
    for (let minute = 0; minute < SAVED_LIMIT; minute++) addSaved("pres=D_CA", at(minute), store);
    expect(addSaved("pres=R_CA", at(59), store)).toBe("full");
    expect(readSaved(store)).toHaveLength(SAVED_LIMIT);
  });
  it("survives storage that throws, is missing, or holds junk", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    expect(readSaved(broken)).toEqual([]);
    expect(addSaved("pres=D_CA", at(1), broken)).toBe("failed");
    expect(removeSaved("x", broken)).toBe(false);
    expect(addSaved("pres=D_CA", at(1), null)).toBe("failed");
    for (const junk of ["{", "7", "null", '[null,{"map":3},{"map":"pres=D_CA","savedAt":"soon"}]']) expect(readSaved({ getItem: () => junk, setItem: () => undefined })).toEqual([]);
  });
});

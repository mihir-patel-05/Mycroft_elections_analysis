import { describe, expect, it } from "vitest";
import type { LiveBoard } from "@/features/war-room/results/liveResults";
import { DEFAULT_LIST, listRows, raceOrder, readListParams, shownRows, statusText, writeListParams } from "./list";
import { race } from "./testRaces";

const board = (races: ReturnType<typeof race>[]) => ({ races: new Map(races.map((item) => [item.code, item])) }) as LiveBoard;
const called = { ...race([["a", "D", 5080], ["b", "R", 4920]], {}, "a"), code: "PA-07" };
const close = { ...race([["c", "D", 5005], ["d", "R", 4995]]), code: "GA-SEN", office: "US_SENATE" as const };
const certified = { ...race([["e", "R", 6000], ["f", "D", 4000]], { certified: true, finalStatus: { status: "RECOUNT" as const, label: "", lastChangedAt: "" } }, "e"), code: "AK-00" };
const rows = listRows(raceOrder(["PA-07", "GA-SEN", "AK-00", "NH-01"]), board([called, close, certified]), () => null);

describe("the race list", () => {
  it("lists every race in state order, a race not reported yet included", () => {
    expect(rows.map((row) => row.code)).toEqual(["AK-00", "GA-SEN", "NH-01", "PA-07"]);
    const missing = rows.find((row) => row.code === "NH-01")!;
    expect(missing.result).toBe("Not reported yet");
    expect(statusText(missing)).toBe("Not reported yet");
  });
  it("filters by chamber, state, status and words", () => {
    const show = (more: Partial<typeof DEFAULT_LIST>) => shownRows(rows, { ...DEFAULT_LIST, ...more }).map((row) => row.code);
    expect(show({ chamber: "senate" })).toEqual(["GA-SEN"]);
    expect(show({ state: "PA" })).toEqual(["PA-07"]);
    expect(show({ status: "not-called" })).toEqual(["GA-SEN", "NH-01"]);
    expect(show({ status: "recount" })).toEqual(["AK-00"]);
    expect(show({ q: "candidate f" })).toEqual(["AK-00"]);
    expect(show({ q: "georgia" })).toEqual(["GA-SEN"]);
  });
  it("sorts closest first with unreported races last, and never by party", () => {
    expect(shownRows(rows, { ...DEFAULT_LIST, sort: "closest" }).map((row) => row.code)).toEqual(["GA-SEN", "PA-07", "AK-00", "NH-01"]);
    expect(shownRows(rows, { ...DEFAULT_LIST, sort: "votes" }).map((row) => row.code)).toEqual(["AK-00", "GA-SEN", "PA-07", "NH-01"]);
  });
  it("says the status in words", () => {
    expect(statusText(rows.find((row) => row.code === "AK-00")!)).toBe("Certified · Recount");
    expect(statusText(rows.find((row) => row.code === "PA-07")!)).toBe("Called, not certified");
  });
  it("keeps its filters in the address, leaving out the defaults", () => {
    const params = readListParams(new URLSearchParams("chamber=house&state=pa&status=called&sort=closest&q=lehigh&chamber=x"));
    expect(params).toEqual({ chamber: "house", state: "PA", status: "called", sort: "closest", q: "lehigh" });
    expect(writeListParams(params).toString()).toBe("chamber=house&state=PA&status=called&sort=closest&q=lehigh");
    expect(writeListParams(DEFAULT_LIST).toString()).toBe("");
    expect(readListParams(new URLSearchParams("state=ZZ&sort=party")).state).toBeNull();
  });
});

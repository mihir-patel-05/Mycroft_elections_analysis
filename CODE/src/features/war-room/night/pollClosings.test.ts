import { describe, expect, it } from "vitest";
import { stateMapItems } from "@/features/election-dashboard/map";
import { etHourMinute } from "../clock";
import { closedCount, closingFor, closingSlots, et, POLL_CLOSINGS } from "./pollClosings";

describe("poll closings", () => {
  it("lists every state and DC once", () => {
    const states = POLL_CLOSINGS.map((item) => item.state).sort();
    expect(states).toEqual([...stateMapItems.map((item) => item.code), "DC"].sort());
  });

  it("starts at 18:00 ET", () => {
    expect(Math.min(...POLL_CLOSINGS.map((item) => item.close))).toBe(et(18));
  });

  it("runs on Eastern standard time, midnight into Nov 4", () => {
    expect(etHourMinute(et(19, 30))).toBe("19:30");
    expect(new Date(et(24)).toISOString()).toBe("2026-11-04T05:00:00.000Z");
    expect(etHourMinute(et(25))).toBe("01:00");
  });

  it("closes the last polls after most of the state", () => {
    for (const item of POLL_CLOSINGS) if (item.last) expect(item.last).toBeGreaterThan(item.close);
  });

  it("groups the timeline by closing time", () => {
    const slots = closingSlots();
    expect(slots.map((slot) => etHourMinute(slot.close))).toEqual(["18:00", "19:00", "19:30", "20:00", "20:30", "21:00", "22:00", "23:00", "00:00"]);
    expect(slots[2].states.map((item) => item.state)).toEqual(["NC", "OH", "WV"]);
    expect(closingFor("IA")?.close).toBe(et(21));
  });

  it("counts the states where polls have closed", () => {
    expect(closedCount(et(17))).toBe(0);
    expect(closedCount(et(19))).toBe(8);
  });
});

import { describe, expect, it } from "vitest";
import { comparePath, placeKind, replayPath } from "./paths";
import { asOfEt, dateTimeEt, margin, points, price, swing, timeEt, votes } from "./format";

describe("format", () => {
  it("shows missing as a dash, never as zero", () => {
    expect([votes(null), margin(undefined), swing(null), price(null), dateTimeEt(null)]).toEqual(["–", "–", "–", "–", "–"]);
    expect(votes(0)).toBe("0");
  });
  it("writes both directions the same way", () => {
    expect(margin(4.25)).toBe("D+4.3");
    expect(margin(-4.25)).toBe("R+4.3");
    expect(margin(0)).toBe("Tie");
    expect(swing(4.2)).toBe("4.2 points toward Democrats");
    expect(swing(-4.2)).toBe("4.2 points toward Republicans");
    expect(swing(-1)).toBe("1.0 point toward Republicans");
  });
  it("never rounds a real margin to zero", () => expect(points(-0.04)).toBe("0.04"));
  it("reads numbers as epoch seconds and shows Eastern time", () => {
    const at = Date.UTC(2026, 10, 4, 2, 5) / 1000;
    expect(timeEt(at)).toBe("9:05 PM ET");
    expect(dateTimeEt(new Date(at * 1000))).toBe("Nov 3, 9:05 PM ET");
  });
  it("dates a source by its own day, with the year", () => {
    expect(asOfEt("2026-11-02")).toBe("Nov 2, 2026");
    expect(asOfEt("2026-11-03T23:00:00Z")).toBe("Nov 3, 2026, 6:00 PM ET");
  });
});

describe("paths", () => {
  it("tells states, districts and counties apart", () => {
    expect([placeKind("PA"), placeKind("PA-07"), placeKind("AK-00"), placeKind("42017"), placeKind("GA-SEN"), placeKind("pa")])
      .toEqual(["state", "district", "district", "county", null, null]);
  });
  it("leaves empty values out of a link", () => {
    expect(replayPath()).toBe("/replay");
    expect(replayPath(1793757900, "NH-01")).toBe("/replay?at=1793757900&race=NH-01");
    expect(comparePath({ from: "2020-president", to: "2024-president", state: null })).toBe("/compare?from=2020-president&to=2024-president");
  });
});

import { describe, expect, it } from "vitest";
import { etClock, etDate, etHourMinute } from "./clock";

describe("clocks", () => {
  // 17:12:04 UTC on Oct 29 is 13:12:04 EDT; on Nov 3 the same UTC time is 12:12:04 EST.
  const october = Date.parse("2026-10-29T17:12:04Z");
  const november = Date.parse("2026-11-03T17:12:04Z");

  it("follows daylight saving in Eastern time", () => {
    expect(etClock(october)).toBe("13:12:04");
    expect(etClock(november)).toBe("12:12:04");
  });

  it("uses a 24-hour clock, with midnight as 00", () => {
    expect(etHourMinute(Date.parse("2026-11-04T05:00:00Z"))).toBe("00:00");
    expect(etHourMinute(Date.parse("2026-11-04T00:30:00Z"))).toBe("19:30");
  });

  it("prints the Eastern day", () => {
    expect(etDate(Date.parse("2026-11-04T04:59:00Z"))).toBe("NOV 3");
  });
});

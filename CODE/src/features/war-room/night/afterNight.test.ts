import { describe, expect, it } from "vitest";
import { nightOver, noPrice, NIGHT_OVER_AT } from "./afterNight";

describe("after the night", () => {
  it("says the markets have closed once the night is over, and keeps the old reason before", () => {
    expect(nightOver(NIGHT_OVER_AT - 1)).toBe(false);
    expect(nightOver(NIGHT_OVER_AT)).toBe(true);
    expect(noPrice(NIGHT_OVER_AT - 1, "Waiting for Kalshi prices…")).toBe("Waiting for Kalshi prices…");
    expect(noPrice(Date.parse("2026-12-20T12:00:00Z"), "Waiting for Kalshi prices…")).toBe("Kalshi's 2026 markets have closed");
  });
});

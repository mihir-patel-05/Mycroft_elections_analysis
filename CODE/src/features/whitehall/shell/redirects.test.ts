import { describe, expect, it } from "vitest";
import { warRoomRedirect } from "./redirects";

describe("warRoomRedirect", () => {
  it.each([
    ["/war-room", "/"],
    ["/war-room/", "/"],
    ["/war-room/map", "/map"],
    ["/war-room/race/PA-07", "/races/PA-07"],
    ["/war-room/race/NC-SEN/", "/races/NC-SEN"],
    ["/war-room/race", "/races"],
    ["/war-room/signals", "/signals"],
    ["/war-room/night", "/night"],
    ["/war-room/wall", "/night/wall"],
    ["/war-room/news", "/news"],
    ["/war-room/sim", "/simulator/midterms"],
    ["/war-room/sim/ec", "/simulator"],
    ["/war-room/early-vote", "/early-vote"],
  ])("sends %s to %s", (from, to) => expect(warRoomRedirect(from)).toBe(to));

  it("sends an address that never existed home", () => {
    expect(warRoomRedirect("/war-room/nonsense")).toBe("/");
    expect(warRoomRedirect("/war-room/race/PA-07/extra")).toBe("/");
    expect(warRoomRedirect("/war-room/constructor")).toBe("/");
  });
});

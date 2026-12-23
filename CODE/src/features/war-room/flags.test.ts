import { describe, expect, it } from "vitest";
import { ALL_ON, keepFlags, parseFlags, readLastFlags, WAR_ROOM_FLAG_NAMES } from "./flags";

describe("War Room flags", () => {
  it("are all on until the API says otherwise", () => {
    expect(parseFlags(null)).toEqual(ALL_ON);
    expect(parseFlags({ error: "down" })).toEqual(ALL_ON);
    expect(Object.values(ALL_ON).every(Boolean)).toBe(true);
    expect(Object.keys(ALL_ON)).toEqual([...WAR_ROOM_FLAG_NAMES]);
  });

  it("read the API's booleans and ignore anything else", () => {
    const flags = parseFlags({ flags: { watchlist_alerts: false, runoff_labels: "false", nonsense: false } });
    expect(flags.watchlist_alerts).toBe(false);
    expect(flags.runoff_labels).toBe(true);
    expect("nonsense" in flags).toBe(false);
  });

  it("start from the last answer this browser got", () => {
    const kept = new Map<string, string>();
    const store = () => ({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    expect(readLastFlags(store)).toEqual(ALL_ON);
    keepFlags({ ...ALL_ON, wall_mode: false }, store);
    expect(readLastFlags(store)).toEqual({ ...ALL_ON, wall_mode: false });
  });

  it("are all on when storage is blocked or holds something else", () => {
    const blocked = () => { throw new Error("blocked"); };
    expect(readLastFlags(blocked)).toEqual(ALL_ON);
    expect(() => keepFlags(ALL_ON, blocked)).not.toThrow();
    for (const junk of ["{", "7", "null"]) expect(readLastFlags(() => ({ getItem: () => junk, setItem: () => undefined }))).toEqual(ALL_ON);
  });
});

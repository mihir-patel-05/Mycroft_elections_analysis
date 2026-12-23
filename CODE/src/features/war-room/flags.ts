import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { API_BASE_URL } from "@/lib/apiBase";

/**
 * Runtime off switches for the War Room's election-night extras, set by an admin (admin dashboard, War Room switches)
 * without a deploy. Every flag is on until the API says otherwise, and the last answer is kept if the API stops
 * answering, so a blip never flips a switch. The browser keeps that answer too, so a panel that is switched off does
 * not flash up on the next visit. Refreshed every minute.
 */
export const WAR_ROOM_FLAG_NAMES = [
  "runoff_labels",
  "retracted_calls",
  "stale_prices",
  "caucus_note",
  "control_banner",
  "watchlist_alerts",
  "wall_mode",
  "market_alerts",
] as const;

export type WarRoomFlag = (typeof WAR_ROOM_FLAG_NAMES)[number];
export type WarRoomFlags = Record<WarRoomFlag, boolean>;

export const ALL_ON: WarRoomFlags = Object.fromEntries(WAR_ROOM_FLAG_NAMES.map((name) => [name, true])) as WarRoomFlags;

/** Reads the API's answer; anything missing or not a boolean stays on. */
export function parseFlags(body: unknown): WarRoomFlags {
  const flags = { ...ALL_ON };
  const raw = body && typeof body === "object" ? (body as { flags?: unknown }).flags : null;
  if (raw && typeof raw === "object") {
    for (const name of WAR_ROOM_FLAG_NAMES) {
      const value = (raw as Record<string, unknown>)[name];
      if (typeof value === "boolean") flags[name] = value;
    }
  }
  return flags;
}

const KEY = "war-room.flags.v1";
type Store = Pick<Storage, "getItem" | "setItem">;
/** The last answer this browser got, or everything on. Blocked storage only means nothing is remembered. */
export function readLastFlags(store: () => Store = () => window.localStorage): WarRoomFlags {
  try {
    return parseFlags(JSON.parse(store().getItem(KEY) ?? "null"));
  } catch {
    return ALL_ON;
  }
}
export function keepFlags(flags: WarRoomFlags, store: () => Store = () => window.localStorage) {
  try {
    store().setItem(KEY, JSON.stringify({ flags }));
  } catch {
    // Not kept.
  }
}

export function useWarRoomFlags(): WarRoomFlags {
  const [last] = useState(() => readLastFlags());
  const query = useQuery({
    queryKey: ["war-room", "flags"],
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    staleTime: 30_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const response = await fetch(`${API_BASE_URL}/api/war-room/flags`, { signal });
      if (!response.ok) throw new Error(`Flags returned ${response.status}`);
      const flags = parseFlags(await response.json());
      keepFlags(flags);
      return flags;
    },
  });
  return query.data ?? last;
}

export function useWarRoomFlag(name: WarRoomFlag): boolean {
  return useWarRoomFlags()[name];
}

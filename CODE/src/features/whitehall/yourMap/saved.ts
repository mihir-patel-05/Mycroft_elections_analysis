import { useCallback, useEffect, useState } from "react";
import { mapFromText, mapText } from "./address";
import { countElectoral } from "./count";

/**
 * Maps kept in this browser, newest first. Like the simulator's saved forecast (simulator/savedForecast.ts): no
 * account, nothing sent to the server, and a blocked or full storage only means the map isn't kept.
 */
const KEY = "whitehall.your-map.v1";
export const SAVED_LIMIT = 20;

export interface SavedMap {
  /** ISO time it was saved, which also names it. */
  savedAt: string;
  /** The map as its address writes it. */
  map: string;
}
type Store = Pick<Storage, "getItem" | "setItem">;
function defaultStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readSaved(store: Store | null = defaultStore()): SavedMap[] {
  try {
    const value: unknown = JSON.parse(store?.getItem(KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value
      .filter((item): item is SavedMap => typeof item?.map === "string" && typeof item?.savedAt === "string" && !Number.isNaN(Date.parse(item.savedAt)))
      .map(({ map, savedAt }) => ({ savedAt, map: mapText(mapFromText(map)) }));
  } catch {
    return [];
  }
}
/** Whether the browser kept it. */
function write(saved: SavedMap[], store: Store | null) {
  try {
    if (!store) return false;
    store.setItem(KEY, JSON.stringify(saved));
    return true;
  } catch {
    return false;
  }
}

export type SaveResult = "saved" | "full" | "failed";
/** A full list says so: the oldest map is never dropped to make room. */
export function addSaved(map: string, now = new Date(), store: Store | null = defaultStore()): SaveResult {
  const saved = readSaved(store);
  if (saved.length >= SAVED_LIMIT) return "full";
  const savedAt = now.toISOString();
  return write([{ savedAt, map }, ...saved.filter((item) => item.savedAt !== savedAt)], store) ? "saved" : "failed";
}
export const removeSaved = (savedAt: string, store: Store | null = defaultStore()) => write(readSaved(store).filter((item) => item.savedAt !== savedAt), store);

/** "Dec 21, 2026, 3:14 PM" in the viewer's own time zone. With the year: a map can wait two years for its result. */
export const savedOn = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** "Electoral votes D 226, R 312 · 12 Senate seats": enough to tell two saved maps apart. */
export function savedSummary(text: string) {
  const map = mapFromText(text);
  const size = (picks: object) => Object.keys(picks).length;
  const { D, R } = countElectoral(map.president);
  const parts = [
    size(map.president) ? `Electoral votes D ${D}, R ${R}` : "",
    size(map.senate) ? `${size(map.senate)} Senate ${size(map.senate) === 1 ? "seat" : "seats"}` : "",
    size(map.dem) ? `${size(map.dem)} Democratic nomination ${size(map.dem) === 1 ? "state" : "states"}` : "",
    size(map.rep) ? `${size(map.rep)} Republican nomination ${size(map.rep) === 1 ? "state" : "states"}` : "",
  ].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  return map.nominees.D || map.nominees.R ? "Nominees only" : "Changes to the candidate lists only";
}

/** The list, kept in step with other tabs. */
export function useSavedMaps() {
  const [saved, setSaved] = useState(() => readSaved());
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === KEY) setSaved(readSaved()); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const save = useCallback((map: string) => {
    const result = addSaved(map);
    setSaved(readSaved());
    return result;
  }, []);
  const remove = useCallback((savedAt: string) => {
    const done = removeSaved(savedAt);
    setSaved(readSaved());
    return done;
  }, []);
  return { saved, save, remove };
}

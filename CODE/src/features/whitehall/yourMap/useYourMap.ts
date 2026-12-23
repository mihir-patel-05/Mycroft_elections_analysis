import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { isOldLink, mapFromText, mapText, readAddress, readMode, writeAddress, writeMode } from "./address";
import { cameFromLink, readMine, rememberMine } from "./origin";
import type { Mode, YourMap } from "./picks";
import type { SavedMap } from "./saved";

/** `own`: the map at that point was made here, not opened from a link. */
interface Step { text: string; mode: Mode; what: string; own: boolean }
const UNDO_LIMIT = 50;
/** Two changes can land in one tick, so each starts from the address as it is now. */
const address = () => ({ search: window.location.search, hash: window.location.hash });
const modeIn = (search: string) => readMode(new URLSearchParams(search));
const withMode = (search: string, mode: Mode) => writeMode(new URLSearchParams(search), mode).toString();

/** The map in the address, and every way to change it. Undo is kept for this visit only. */
export function useYourMap(saved: SavedMap[]) {
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const map = useMemo(() => readAddress({ search, hash }), [search, hash]);
  const mode = modeIn(search);
  const text = mapText(map);
  const fromLink = useMemo(() => cameFromLink(text, readMine(), saved), [text, saved]);
  const [steps, setSteps] = useState<Step[]>([]);

  const go = useCallback((next: { search: string; hash: string }) => void navigate(next, { replace: true, preventScrollReset: true }), [navigate]);
  const setMode = useCallback((next: Mode) => go({ ...address(), search: withMode(address().search, next) }), [go]);

  // An old link's map leaves the query string at once, so nothing the page loads next carries it to a server.
  useEffect(() => { if (isOldLink({ search })) go(writeAddress(address(), readAddress(address()))); }, [search, go]);

  /** `what` names the change for Undo: "Ohio". A change that changes nothing is not a step. */
  const change = useCallback((what: string, update: (map: YourMap) => YourMap) => {
    const current = address();
    const before = readAddress(current);
    const after = update(before);
    if (mapText(after) === mapText(before)) return;
    // Changing someone else's map doesn't make it this visitor's: its names are still in it.
    const own = !cameFromLink(mapText(before), readMine(), saved);
    if (own) rememberMine(mapText(after));
    setSteps((all) => [...all.slice(1 - UNDO_LIMIT), { text: mapText(before), mode: modeIn(current.search), what, own }]);
    go(writeAddress(current, after));
  }, [go, saved]);

  const last = steps.at(-1) ?? null;
  const undo = useCallback(() => {
    if (!last) return;
    setSteps((all) => all.slice(0, -1));
    if (last.own) rememberMine(last.text);
    const next = writeAddress(address(), mapFromText(last.text));
    go({ ...next, search: withMode(next.search, last.mode) });
  }, [go, last]);

  return { map, mode, fromLink, setMode, change, undo, undoes: last?.what ?? null };
}

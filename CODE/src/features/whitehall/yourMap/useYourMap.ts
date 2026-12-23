import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { isOldLink, mapFromText, mapText, readAddress, readMode, writeAddress, writeMode } from "./address";
import type { Mode, YourMap } from "./picks";

interface Step { text: string; mode: Mode; what: string }
const UNDO_LIMIT = 50;
/** Two changes can land in one tick, so each starts from the address as it is now. */
const address = () => ({ search: window.location.search, hash: window.location.hash });
const modeIn = (search: string) => readMode(new URLSearchParams(search));
const withMode = (search: string, mode: Mode) => writeMode(new URLSearchParams(search), mode).toString();

/** The map in the address, and every way to change it. Undo is kept for this visit only. */
export function useYourMap() {
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const map = useMemo(() => readAddress({ search, hash }), [search, hash]);
  const mode = modeIn(search);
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
    setSteps((all) => [...all.slice(1 - UNDO_LIMIT), { text: mapText(before), mode: modeIn(current.search), what }]);
    go(writeAddress(current, after));
  }, [go]);

  const last = steps.at(-1) ?? null;
  const undo = useCallback(() => {
    if (!last) return;
    setSteps((all) => all.slice(0, -1));
    const next = writeAddress(address(), mapFromText(last.text));
    go({ ...next, search: withMode(next.search, last.mode) });
  }, [go, last]);

  return { map, mode, setMode, change, undo, undoes: last?.what ?? null };
}

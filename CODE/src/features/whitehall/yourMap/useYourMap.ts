import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { mapFromText, mapText, readMap, readMode, writeMap, writeMode } from "./address";
import type { Mode, YourMap } from "./picks";

interface Step { text: string; mode: Mode; what: string }
const UNDO_LIMIT = 50;
/** Two changes can land in one tick, so each starts from the address as it is now. */
const address = () => new URLSearchParams(window.location.search);

/** The map in the address, and every way to change it. Undo is kept for this visit only. */
export function useYourMap() {
  const [search, setSearch] = useSearchParams();
  const map = useMemo(() => readMap(search), [search]);
  const mode = readMode(search);
  const [steps, setSteps] = useState<Step[]>([]);

  const go = useCallback((next: URLSearchParams) => setSearch(next, { replace: true, preventScrollReset: true }), [setSearch]);
  const setMode = useCallback((next: Mode) => go(writeMode(address(), next)), [go]);

  /** `what` names the change for Undo: "Ohio". A change that changes nothing is not a step. */
  const change = useCallback((what: string, update: (map: YourMap) => YourMap) => {
    const current = address();
    const before = readMap(current);
    const after = update(before);
    if (mapText(after) === mapText(before)) return;
    setSteps((all) => [...all.slice(1 - UNDO_LIMIT), { text: mapText(before), mode: readMode(current), what }]);
    go(writeMap(current, after));
  }, [go]);

  const last = steps.at(-1) ?? null;
  const undo = useCallback(() => {
    if (!last) return;
    setSteps((all) => all.slice(0, -1));
    go(writeMode(writeMap(address(), mapFromText(last.text)), last.mode));
  }, [go, last]);

  return { map, mode, setMode, change, undo, undoes: last?.what ?? null };
}

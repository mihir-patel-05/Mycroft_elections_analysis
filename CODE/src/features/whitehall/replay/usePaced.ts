import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The newest value the device can keep up with. Each drawing is followed by a rest as long as it took, so a slow
 * phone still answers the slider. `useDeferredValue` is not used: a drag restarts its render every frame, so on a
 * slow phone the panes would not move until the drag ended.
 */
export function usePaced<T>(value: T): T {
  const [shown, setShown] = useState(value);
  const latest = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const startedAt = useRef<number | null>(null);
  const freeAt = useRef(0);

  useLayoutEffect(() => {
    if (startedAt.current === null) return;
    const now = performance.now();
    freeAt.current = now + (now - startedAt.current);
  }, [shown]);

  useEffect(() => {
    latest.current = value;
    // One timer at a time, never restarted: it draws whatever is newest when it fires.
    if (value === shown || timer.current !== undefined) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      startedAt.current = performance.now();
      setShown(latest.current);
    }, Math.max(0, freeAt.current - performance.now()));
  }, [value, shown]);

  useEffect(() => () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  return shown;
}

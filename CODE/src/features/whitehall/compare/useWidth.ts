import { useCallback, useState } from "react";

/** An element's width in pixels, so a chart draws its text at full size on a phone instead of shrinking it. */
export function useWidth(initial: number): [(element: HTMLElement | null) => (() => void) | void, number] {
  const [width, setWidth] = useState(initial);
  const [observer] = useState(() => (typeof ResizeObserver === "undefined" ? null : new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))));
  const ref = useCallback((element: HTMLElement | null) => {
    observer?.disconnect();
    if (element) observer?.observe(element);
  }, [observer]);
  return [ref, width];
}

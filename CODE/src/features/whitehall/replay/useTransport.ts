import { useCallback, useEffect, useRef, useState } from "react";
import { callFrame, playNext, type Axis } from "./axis";
import type { ReplayIndex } from "./engine";

/** Steps shown each second. One step is five minutes on the night. */
export const SPEEDS = [
  { label: "½×", steps: 2, name: "Half speed" },
  { label: "1×", steps: 4, name: "Normal speed" },
  { label: "2×", steps: 8, name: "Twice as fast" },
  { label: "4×", steps: 16, name: "Four times as fast" },
];
/** Someone who asked their device for less movement starts at the slowest speed. Nothing plays by itself for anyone. */
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export interface Transport {
  frame: number;
  playing: boolean;
  steps: number;
  setSteps: (steps: number) => void;
  /** Go to a frame and stop playing. */
  seek: (frame: number) => void;
  toggle: () => void;
  step: (by: number) => void;
  /** To the next or previous call, if there is one. */
  toCall: (direction: 1 | -1) => void;
}

export function useTransport(index: ReplayIndex, axis: Axis, initial: () => number): Transport {
  const last = index.night.frames.length - 1;
  const [frame, setFrame] = useState(initial);
  const [playing, setPlaying] = useState(false);
  const [steps, setSteps] = useState(() => SPEEDS[reducedMotion() ? 0 : 1].steps);
  /** The frame as it will be, so key presses that arrive between two draws all count. */
  const current = useRef(frame);

  const show = useCallback((next: number) => {
    current.current = Math.max(0, Math.min(last, next));
    setFrame(current.current);
  }, [last]);
  const seek = useCallback((next: number) => {
    setPlaying(false);
    show(next);
  }, [show]);

  useEffect(() => {
    if (!playing) return;
    let request = 0;
    let before = performance.now();
    let owed = 0;
    const tick = (now: number) => {
      // After a pause in drawing (a hidden tab, a slow moment) carry on from here instead of racing to catch up.
      owed += Math.min(now - before, 250);
      before = now;
      let next: number | null = current.current;
      while (owed >= 1000 / steps && next !== null) {
        owed -= 1000 / steps;
        next = playNext(index, axis, next);
        if (next !== null) show(next);
      }
      if (next === null || next === last) setPlaying(false);
      else request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [playing, steps, index, axis, last, show]);

  const toggle = useCallback(() => {
    if (!playing && current.current === last) show(0);
    setPlaying(!playing);
  }, [playing, last, show]);
  const step = useCallback((by: number) => seek(current.current + by), [seek]);
  const toCall = useCallback((direction: 1 | -1) => {
    const next = callFrame(index, current.current, direction);
    if (next !== null) seek(next);
  }, [index, seek]);

  return { frame, playing, steps, setSteps, seek, toggle, step, toCall };
}

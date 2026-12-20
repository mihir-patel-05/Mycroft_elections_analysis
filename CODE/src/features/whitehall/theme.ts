import { useSyncExternalStore } from "react";

/**
 * Light or dark, for every Whitehall screen. The choice is kept in this browser; until someone makes one, the
 * system's setting decides. The shell writes it to <html data-theme>, where whitehall.css reads it.
 */
export type Theme = "light" | "dark";
const KEY = "whitehall-theme";
const listeners = new Set<() => void>();

function stored(): Theme | null {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}
const systemQuery = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null);

/** Kept here as well, so the button still works when storage is blocked. */
let chosen: Theme | null = null;
export const currentTheme = (): Theme => chosen ?? stored() ?? (systemQuery()?.matches ? "dark" : "light");

export function setTheme(theme: Theme) {
  chosen = theme;
  try { window.localStorage.setItem(KEY, theme); } catch { /* Private window: the choice lasts for this tab. */ }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const query = systemQuery();
  query?.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    query?.removeEventListener("change", listener);
  };
}

export const useTheme = () => useSyncExternalStore(subscribe, currentTheme, () => "light" as Theme);

/** The tokens a canvas needs, read from the page: MapLibre and <canvas> cannot use CSS variables. Read again when the theme changes. */
export function readTokens<K extends string>(names: readonly K[], element: Element = document.documentElement): Record<K, string> {
  const style = getComputedStyle(element);
  return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(`--${name}`).trim()])) as Record<K, string>;
}

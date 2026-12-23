import { BLANK_TEXT } from "./address";
import type { SavedMap } from "./saved";

/**
 * Whether the map on screen was made here or came in a link. The text of the last map made in this tab is remembered,
 * so a reload still knows it. Any other map in the address came from outside, unless it is saved in this browser.
 */
const KEY = "whitehall.your-map.mine";
type Store = Pick<Storage, "getItem" | "setItem">;
const tabStore = (): Store => window.sessionStorage;
/** Used when the browser blocks storage. */
let inMemory: string | null = null;

export function readMine(store: () => Store = tabStore): string | null {
  try {
    return store().getItem(KEY) ?? inMemory;
  } catch {
    return inMemory;
  }
}
export function rememberMine(text: string, store: () => Store = tabStore) {
  inMemory = text;
  try {
    store().setItem(KEY, text);
  } catch {
    // Remembered until the page closes.
  }
}
export const cameFromLink = (text: string, mine: string | null, saved: SavedMap[]) =>
  text !== BLANK_TEXT && text !== mine && !saved.some((item) => item.map === text);

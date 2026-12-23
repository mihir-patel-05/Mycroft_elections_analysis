/** The element an address's hash names: "#polls" → "polls". Null when there is none or it can't be decoded ("#%"). */
export function hashId(hash: string): string | null {
  try {
    return decodeURIComponent(hash.slice(1)) || null;
  } catch {
    return null;
  }
}

/** Names a viewer types. The same rules as the backend's list (backend/src/features/presidential-field/names.ts), so one person gets one key. */

export const NAME_LIMIT = 80;

/** "Jane Q. Doe" → "jane-q-doe", and "J.D. Vance", "J. D. Vance" and "JD Vance" → "jd-vance". Empty when nothing is left. */
export function slugOf(name: string): string {
  const words = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’`]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  const joined: string[] = [];
  let initials = false;
  for (const word of words) {
    const initial = /^[a-z]$/.test(word);
    if (initial && initials) joined[joined.length - 1] += word;
    else joined.push(word);
    initials = initial;
  }
  return joined.join("-");
}

const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);
/** First name, last name and suffix. Empty for a single name. */
function shortKey(name: string): string {
  const words = slugOf(name).split("-").filter(Boolean);
  const suffix = words.length > 2 && SUFFIXES.has(words[words.length - 1]) ? words.pop()! : "";
  return words.length < 2 ? "" : [words[0], words[words.length - 1], suffix].join("|");
}
/** "Jane Q. Doe" is "Jane Doe", but "John Doe Jr." is not "John Doe". Nicknames are not guessed. */
export function samePerson(a: string, b: string): boolean {
  const slug = slugOf(a);
  if (!slug) return false;
  const short = shortKey(a);
  return slug === slugOf(b) || (short !== "" && short === shortKey(b));
}

export const tidyName = (name: string) => name.trim().replace(/\s+/g, " ");

/** What is wrong with a tidied name, or null. A link can carry any text, so only what a name is made of gets through. */
export function nameProblem(name: string): string | null {
  if (!name) return "Type a name first.";
  if (name.length > NAME_LIMIT) return `Use ${NAME_LIMIT} characters or fewer.`;
  if (!/^[\p{L}\p{M}\p{N} .,'’-]+$/u.test(name)) return "Use only letters, numbers, spaces, periods, hyphens and apostrophes.";
  if (name.replace(/,\s*(jr|sr|ii|iii|iv)\.?$/i, "").includes(",")) return "Write the first name first, such as Jane Doe.";
  if (!slugOf(name)) return "Write the name in Latin letters.";
  return null;
}

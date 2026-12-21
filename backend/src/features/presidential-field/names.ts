/** Names in the presidential field: the key a shared link uses, who is the same person, and FEC names made readable. */

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * "Jane Q. Doe" → "jane-q-doe". Dots, accents and apostrophes go, and initials written apart run together, so
 * "J.D. Vance", "J. D. Vance" and "JD Vance" are all "jd-vance". Empty when the name has no Latin letters.
 */
export function slugOf(name: string): string {
  const words = plain(name).replace(/['’`]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const joined: string[] = [];
  let initials = false;
  for (const word of words) {
    const initial = /^[a-z]$/.test(word);
    if (initial && initials) joined[joined.length - 1] += word;
    else joined.push(word);
    initials = initial;
  }
  return joined.join('-');
}

const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);

/** First name, last name and suffix: what is left when polls or filings add or drop a middle name. */
function shortKey(name: string): string {
  const words = slugOf(name).split('-').filter(Boolean);
  const suffix = words.length > 2 && SUFFIXES.has(words.at(-1)!) ? words.pop()! : '';
  return words.length < 2 ? '' : [words[0], words.at(-1), suffix].join('|');
}

/**
 * Whether two spellings are one person. "Jane Q. Doe" is "Jane Doe", but "John Doe Jr." is not "John Doe": a father
 * and a son can both be in the polls. Nicknames are not guessed.
 */
export function samePerson(a: string, b: string): boolean {
  const slug = slugOf(a);
  if (!slug) return false;
  const short = shortKey(a);
  return slug === slugOf(b) || (short !== '' && short === shortKey(b));
}

const PARTICLES = new Set(['da', 'de', 'del', 'della', 'der', 'den', 'di', 'dos', 'du', 'la', 'le', 'st', 'ten', 'ter', 'van', 'von']);

/** Sorts by last name, then by the whole name: "Chris Van Hollen" goes under V, "John Doe Jr." under D. */
export function compareByLastName(a: string, b: string): number {
  const lastName = (name: string) => {
    const words = plain(name).replace(/[.,]/g, '').split(/\s+/).filter(Boolean);
    while (words.length > 2 && SUFFIXES.has(words.at(-1)!)) words.pop();
    let start = Math.max(words.length - 1, 0);
    while (start > 1 && PARTICLES.has(words[start - 1])) start -= 1;
    return words.slice(start).join(' ');
  };
  return lastName(a).localeCompare(lastName(b), 'en') || a.localeCompare(b, 'en');
}

const TITLES = new Set(['MR', 'MRS', 'MS', 'DR', 'HON', 'REV']);
const FEC_SUFFIXES: Record<string, string> = { JR: 'Jr.', SR: 'Sr.', II: 'II', III: 'III', IV: 'IV' };

function capitalize(word: string): string {
  return word.toLowerCase()
    .replace(/(^|[-'’])(\p{L})/gu, (_all, before: string, letter: string) => before + letter.toUpperCase())
    .replace(/^Mc(\p{L})/u, (_all, letter: string) => `Mc${letter.toUpperCase()}`);
}

/** "VANCE, JD" → "JD Vance"; "DOE, JANE Q MRS." → "Jane Q. Doe". Capitals inside a name are lost at the FEC, so an admin checks it. */
export function nameFromFec(fecName: string): string {
  const comma = fecName.indexOf(',');
  if (comma < 0) return fecName.trim().split(/\s+/).map(capitalize).join(' ');
  const suffixes: string[] = [];
  const words = (text: string) => text.replace(/[.,]/g, ' ').split(/\s+/).filter((word) => {
    const upper = word.toUpperCase();
    if (FEC_SUFFIXES[upper]) suffixes.push(FEC_SUFFIXES[upper]);
    return word && !TITLES.has(upper) && !FEC_SUFFIXES[upper];
  });
  const last = words(fecName.slice(0, comma)).map(capitalize);
  const given = words(fecName.slice(comma + 1)).map((word) => {
    if (word.length === 1) return `${word.toUpperCase()}.`;
    // Two letters with no vowel, or ending in J, are initials: JD, JB, AJ.
    return /^([^AEIOUY]{2}|[A-Z]J)$/i.test(word) ? word.toUpperCase() : capitalize(word);
  });
  return [...given, ...last, ...new Set(suffixes)].join(' ');
}

/**
 * What to call the site a link goes to. The name in a feed is only a claim, and readers see it instead of the address, so
 * a name is shown by itself only when the address backs it up.
 */

/** Well-known outlets by domain: the name we show, then other names feeds use for them. No other site may use these. Change it by pull request. */
const KNOWN_OUTLETS: Record<string, string[]> = {
  'abcnews.com': ['ABC News'], 'abcnews.go.com': ['ABC News'], 'apnews.com': ['AP News', 'Associated Press', 'AP'], 'axios.com': ['Axios'],
  'bbc.com': ['BBC', 'BBC News'], 'bbc.co.uk': ['BBC', 'BBC News'], 'bloomberg.com': ['Bloomberg', 'Bloomberg News'], 'c-span.org': ['C-SPAN'],
  'cbsnews.com': ['CBS News'], 'cnbc.com': ['CNBC'], 'cnn.com': ['CNN'], 'economist.com': ['The Economist'], 'forbes.com': ['Forbes'],
  'foxnews.com': ['Fox News'], 'ft.com': ['Financial Times'], 'huffpost.com': ['HuffPost'], 'latimes.com': ['Los Angeles Times', 'LA Times'],
  'msnbc.com': ['MSNBC'], 'nbcnews.com': ['NBC News'], 'newsweek.com': ['Newsweek'], 'npr.org': ['NPR'], 'nypost.com': ['New York Post'],
  'nytimes.com': ['The New York Times', 'NYT', 'NY Times'], 'pbs.org': ['PBS', 'PBS News', 'PBS NewsHour'], 'politico.com': ['Politico'], 'politico.eu': ['Politico'],
  'propublica.org': ['ProPublica'], 'reuters.com': ['Reuters'], 'rollcall.com': ['Roll Call'], 'semafor.com': ['Semafor'], 'theatlantic.com': ['The Atlantic'],
  'theguardian.com': ['The Guardian'], 'thehill.com': ['The Hill'], 'time.com': ['Time', 'Time Magazine'], 'usatoday.com': ['USA Today'], 'vox.com': ['Vox'],
  'washingtonpost.com': ['The Washington Post'], 'washingtontimes.com': ['The Washington Times'], 'wsj.com': ['The Wall Street Journal', 'WSJ'],
};

const letters = (text: string) => text.toLowerCase().replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
const KNOWN_NAMES = new Set(Object.values(KNOWN_OUTLETS).flat().map(letters));

/** The part of a domain someone chose and registered: "wireone" in news.wireone.com and in wireone.co.uk. */
function registeredPart(domain: string): string {
  const parts = domain.split('.');
  const secondLevel = parts.length > 2 && parts.at(-1)!.length === 2 && /^(co|com|org|net|gov|ac|edu)$/.test(parts.at(-2)!);
  return parts.at(secondLevel ? -3 : -2) ?? domain;
}

/** `claimed` is the feed's name for the outlet, `domain` the host its link really goes to. */
export function outletLabel(claimed: string | null, domain: string): string {
  const parts = domain.split('.');
  for (let index = 0; index < parts.length - 1; index += 1) {
    const known = KNOWN_OUTLETS[parts.slice(index).join('.')];
    if (known) return known[0];
  }
  const name = claimed ? letters(claimed) : '';
  if (!claimed || name === '' || KNOWN_NAMES.has(name)) return domain;
  if (claimed.toLowerCase() === domain || letters(registeredPart(domain)).includes(name)) return claimed;
  return `${claimed} (${domain})`;
}

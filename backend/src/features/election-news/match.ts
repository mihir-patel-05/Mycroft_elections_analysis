/**
 * Who an article names, and which party it is about (docs/plans/news_feature_planning.md 4.3). Pure, and the same for
 * every party. When a name is unclear it matches nobody: tagging someone else's story is worse than missing a tag.
 */
import type { FieldParty } from '../presidential-field/contracts.js';
import { compareByLastName, slugOf } from '../presidential-field/names.js';
import type { NewsPerson } from './contracts.js';

export interface ArticleText {
  headline: string;
  snippet: string | null;
  /** Without time windows, as plainQuery gives them. */
  queries: readonly string[];
}

/**
 * Short forms that mean one person, by field key. Only ones that nobody else goes by: "Bernie", "Pete" and "MTG" do
 * not qualify. Someone listed under two spellings needs both keys. Change it by pull request.
 */
const NICKNAMES: Record<string, string[]> = {
  'alexandria-ocasio-cortez': ['AOC'],
  'pete-buttigieg': ['Mayor Pete'],
  'donald-trump-jr': ['Don Jr.', 'Trump Jr.'],
  'robert-f-kennedy-jr': ['RFK Jr.'],
  'robert-kennedy-jr': ['RFK Jr.'],
};

const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);
const PARTICLES = new Set(['da', 'de', 'del', 'della', 'der', 'den', 'di', 'dos', 'du', 'la', 'le', 'st', 'ten', 'ter', 'van', 'von']);
const set = (words: string) => new Set(words.trim().split(/\s+/));

const TITLES = set('sen senator gov governor rep representative congressman congresswoman president vp mayor secretary ambassador mr mrs ms dr');

/** Last names that are also words or places. Alone, they count only after a title: "Sen. Young", not "Young voters". */
const WORD_SURNAMES = set(`
  austin bacon banks black brown burns bush case cash church cotton dallas field fields ford gates good grant gray green
  hill houston hunt hunter jackson king law lincoln long love madison moody park paul pence power price rice rich rose
  scott short speaker steel strong walker washington waters west white wood woods young`);

/**
 * Last names that many people have as a first name, whatever their party. Only after one of these does a capital in a
 * title-case headline suggest someone else: "Kelly Ayotte Signs Budget", but not "Newsom Vaults Ahead".
 */
const FIRST_NAMES = set(`
  alexander allen anthony arthur ashley avery bennett blake brady brooks bruce bryan byron cameron carson carter casey
  cassidy chase clark clay cole cooper craig curtis daniel dean douglas elliott emanuel francis franklin george gordon
  graham haley harris harrison henry howard james jordan joseph keith kelly kennedy kent kim kirk kyle lee leo lewis
  logan marshall martin mason mitchell morgan murphy nelson parker perry pierce preston quinn reagan reed reid
  riley ross roy russell ryan shelby simon spencer stanley stuart taylor thomas todd tucker tyler wallace warren
  wesley`);

/** After any last name, these make a place: "Harris County", "Abbott High". "High-Speed" is not one. */
const PLACES = set('county parish university elementary high street avenue hospital airport');

/** Lowercase even in a title-case headline. */
const SMALL = set('a amid an and as at but by for from in into is its nor of off on onto or over per than the to up upon via vs with');

/**
 * Words that can stand beside a last name without being part of a name. They matter before any last name, where
 * everything in a title-case headline has a capital and "Megyn Kelly" is someone else, and after a FIRST_NAMES one. So
 * nothing here may be a given name (will, rose, drew, grant, may) or follow a name to make another ("poll").
 */
const ORDINARY = new Set([...TITLES, ...set(`
  a an the and or but nor to of in on at by with from as is are was were be been being has have had do does did can
  could should would might must no yes if than then so yet how why what when where who whom whose which that this these
  those it its he she him her his they them their we our you your i my for after before during since until about against
  amid among around behind between beyond despite inside into like near off onto out over past per through toward under
  unlike up upon versus via vs within without again all also already another any back both down each even ever every
  first here just last later least less more most much never next not now once only other own still such there too very
  while isnt wont cant doesnt didnt wouldnt couldnt shouldnt wasnt hasnt arent dont
  says said say tells told talks asks asked eyes eyeing weighs weighing mulls mulling considers considering hints teases
  leads led leading trails tops faces faced slams slammed blasts blasted hits backs backed rips calls called warns warned
  urges urged wins won loses lost runs running run seeks sought launches launched announces announced enters entered
  joins joined drops dropped plans planned wants wanted makes made takes took gets got gives gave goes went heads headed
  visits visited meets met speaks spoke defends defended rejects rejected denies denied declines declined refuses signs
  signed vows vowed pushes pushed builds built opens opened closes ends begins starts keeps kept holds held puts sets
  shows sees saw thinks knows needs looks looking finds leaves left returns draws raises raised surges surged rises
  falls fell gains picks picked chooses endorses endorsed attacks attacked criticizes criticized mocks mocked responds
  responded reacts addresses addressed campaigns campaigning campaigned reportedly officially quietly really actually
  approval beats boosts declares dismisses edges exits favored files hires jumps kicks pledges praises press presses promises
  proposes qualifies questions quits releases reveals rules signals stumps sued sues supports suspends taps targets
  testifies testing touts unveils vetoes votes win
  accused dodges dominates finally formally grilled heckled kickstarts launching rakes racks rallies shakes sharpens
  shrugs skewers skips slips super swings tests vaults
  ahead book memoir podcast backers voters donors adviser advisers aide ally strategist strategists
  former ex vice candidate candidates hopeful nominee incumbent leader general rival rivals potential possible likely
  dem dems democrat democrats democratic republican republicans gop senate presidential pro anti
  campaign ticket team allies aides supporters bid candidacy administration speech interview
  monday tuesday wednesday thursday friday saturday sunday trump biden obama`)]);

interface Word {
  /** Lowercase, without accents, apostrophes or a possessive ending. */
  key: string;
  /** What stands between this word and the one before. */
  gap: string;
  capital: boolean;
  /** "J." or "J.D." */
  initials: boolean;
  possessive: boolean;
  /** In a text where every word has a capital, so this one's says nothing. */
  titled: boolean;
}

function wordsOf(text: string): Word[] {
  const clean = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[‘’ʼ`´]/g, "'");
  const words: Word[] = [];
  let end = 0;
  for (const { 0: raw, index } of clean.matchAll(/\p{L}[\p{L}\p{N}]*(?:'\p{L}+)*/gu)) {
    const stem = raw.replace(/'(s|d|ll|ve|re)$/i, '');
    const word: Word = {
      key: stem.replace(/'/g, '').toLowerCase(), gap: clean.slice(end, index), capital: /^\p{Lu}/u.test(raw),
      initials: stem.length === 1, possessive: stem !== raw, titled: false,
    };
    end = index + raw.length;
    const before = words.at(-1);
    // "J.D." and "J. D." are one word, "jd".
    if (word.initials && before?.initials && /^\.?\s?$/.test(word.gap)) Object.assign(before, { key: before.key + word.key, possessive: word.possessive });
    else words.push(word);
  }
  if (words.every((word) => word.capital || word.gap === '-' || SMALL.has(word.key))) for (const word of words) word.titled = true;
  return words;
}

/** Whether two neighbours can belong to one name: nothing between them but a space, a hyphen, or an initial's dot. */
function touches(before: Word | undefined, word: Word | undefined): boolean {
  if (!before || !word || before.possessive) return false;
  if (SUFFIXES.has(word.key)) return /^,?\s+$/.test(word.gap);
  return (before.initials ? /^\.?\s*$|^-$/ : /^\s+$|^-$/).test(word.gap);
}

const matchesAt = (words: readonly Word[], at: number, keys: readonly string[]) =>
  keys.every((key, k) => words[at + k]?.key === key && (k === 0 || touches(words[at + k - 1], words[at + k])));

interface Name {
  /** Every word but middle initials and the suffix. */
  words: string[];
  initials: string;
  /** How many of `words` are the last name: two for "Van Hollen" and "Ocasio-Cortez". */
  lastCount: number;
  last: string;
  suffix: string;
}

function parseName(name: string): Name {
  const all = wordsOf(name);
  const suffix = all.length > 2 && SUFFIXES.has(all.at(-1)!.key) ? all.pop()!.key : '';
  let start = all.length - 1;
  while (start > 1 && (all[start].gap === '-' || PARTICLES.has(all[start - 1].key))) start -= 1;
  const middle = (index: number) => index > 0 && index < start;
  return {
    words: all.filter((word, index) => !(word.initials && middle(index))).map((word) => word.key),
    initials: all.filter((word, index) => word.initials && middle(index)).map((word) => word.key).join(''),
    lastCount: all.length - start,
    last: all.slice(start).map((word) => word.key).join(' '),
    suffix,
  };
}

/** A middle initial may be on either side, but "Jane Q. Doe" is not "Jane R. Doe", and "John Doe Jr." is not "John Doe". */
function hasFullName(words: readonly Word[], name: Name): boolean {
  return words.some((first, start) => {
    if (first.key !== name.words[0] || !first.capital) return false;
    let at = start;
    let initials = '';
    for (const key of name.words.slice(1)) {
      at += 1;
      if (words[at]?.key !== key && words[at]?.initials && touches(words[at - 1], words[at])) {
        initials += words[at].key;
        at += 1;
      }
      if (words[at]?.key !== key || !touches(words[at - 1], words[at])) return false;
    }
    if (!words[at].capital || (initials && name.initials && initials !== name.initials)) return false;
    const next = words[at + 1];
    const suffix = next && SUFFIXES.has(next.key) && touches(words[at], next) ? next.key : '';
    return suffix === name.suffix;
  });
}

/** Names in the news that hold someone else's last name and that no rule below can tell apart: a pollster, and a man on trial. */
const NOT_THEM = /\bHarvard(?:[\s-]*CAPS)?\s*[/-]\s*Harris\b|\bVance Boelter\b/gi;

/** Read apart, so a name can't start in the headline and end in the summary. */
const wordsIn = ({ headline, snippet }: ArticleText): Word[] => [headline, snippet ?? ''].flatMap((text) =>
  wordsOf(text.replace(NOT_THEM, 'Someone')).map((word, index) => (index === 0 ? { ...word, gap: '\n\n|' } : word)));

/**
 * Whether the text has the last name of someone whose own search found it. With nobody matched, that may still be
 * them: "Kelly Memorabilia Mocks Republicans" must not count as an article about Republicans.
 */
export function hasUnclearName(article: ArticleText): boolean {
  const words = wordsIn(article);
  return article.queries.some((query) => {
    const [, quoted] = /^"([^"]+)"/.exec(query) ?? [];
    if (!quoted) return false;
    const name = parseName(quoted);
    return !name.suffix && !WORD_SURNAMES.has(name.last)
      && words.some((_word, at) => matchesAt(words, at, name.words.slice(-name.lastCount)) && words[at + name.lastCount - 1].capital);
  });
}

/** Whether a search is this person's own. queries-2028.ts puts the full name in double quotes. */
export function isSearchFor(query: string, person: Pick<NewsPerson, 'name'>): boolean {
  return [...query.replace(/[“”]/g, '"').matchAll(/"([^"]+)"/g)].some(([, quoted]) => slugOf(quoted) === slugOf(person.name));
}

/** Matches by last name alone. One use as part of another name ("Megyn Kelly") makes every use in the text unclear. */
function hasLastName(words: readonly Word[], name: Name, lastNames: ReadonlySet<string>, isQuestion: boolean): boolean {
  const last = name.words.slice(-name.lastCount);
  const middle = name.words.slice(1, -name.lastCount);
  const isStrict = FIRST_NAMES.has(name.last) || WORD_SURNAMES.has(name.last);
  const isName = (word: Word, gapAfter: string) => word.capital && !lastNames.has(word.key)
    && !(ORDINARY.has(word.key) && !(word.initials && gapAfter.startsWith('.')));
  const uses = words.flatMap((_word, at) => {
    if (!matchesAt(words, at, last) || !words[at + last.length - 1].capital) return [];
    let start = at;
    for (let m = middle.length - 1; m >= 0 && words[start - 1]?.key === middle[m] && touches(words[start - 1], words[start]); m -= 1) start -= 1;
    return [{ start, end: at + last.length - 1 }];
  });
  const counted = WORD_SURNAMES.has(name.last)
    ? uses.filter(({ start }) => TITLES.has(words[start - 1]?.key) && /^\.?\s+$/.test(words[start].gap))
    : uses;
  return counted.length > 0 && counted.every(({ start, end }) => {
    const [before, after, next] = [words[start - 1], words[end + 1], words[end + 2]];
    // "Will Example Run?" asks about Example. "Will Example Joins Race" is about someone called Will.
    const asks = before?.key === 'will' && isQuestion;
    return !(touches(before, words[start]) && isName(before, words[start].gap) && !asks)
      && !(touches(words[end], after) && after.key !== 'will' && isName(after, '')
        && (isStrict || !after.titled || SUFFIXES.has(after.key) || (PLACES.has(after.key) && next?.gap !== '-')));
  });
}

function hasNickname(words: readonly Word[], key: string, name: Name): boolean {
  return (NICKNAMES[key] ?? []).some((nickname) => {
    const keys = wordsOf(nickname).map((word) => word.key);
    return words.some((word, at) => {
      if (!word.capital || !matchesAt(words, at, keys)) return false;
      const before = words[at - 1];
      // "Fred Trump Jr." is someone else.
      return keys[0] !== name.last || !touches(before, word) || !before.capital || ORDINARY.has(before.key);
    });
  });
}

/** Everyone on the list whom the headline or summary names, by last name. */
export function matchPeople(article: ArticleText, people: readonly NewsPerson[]): NewsPerson[] {
  const words = wordsIn(article);
  const isQuestion = article.headline.includes('?');
  const names = people.map((person) => ({ person, name: parseName(person.name) }));
  const lastNames = new Set(names.map(({ name }) => name.last));
  return names.filter(({ person, name }) => {
    if (hasFullName(words, name) || hasNickname(words, person.key, name)) return true;
    if (name.suffix || name.words.length < 2) return false;
    if (!article.queries.some((query) => isSearchFor(query, person))) return false;
    if (names.some((other) => other.person.key !== person.key && other.name.last === name.last)) return false;
    return hasLastName(words, name, lastNames, isQuestion);
  }).map(({ person }) => person).sort((a, b) => compareByLastName(a.name, b.name));
}

/** "Democratic institutions", "republican form of government": the idea, not the party. One list for both words. */
const NOT_PARTY = '(?!\\s+(?:process(?:es)?|institutions?|norms?|values|ideals?|principles?|forms?|governments?|governance|systems?|republics?|backsliding|rights|freedoms?|society|societies|guards?|army|socialis[tm]s?|unionists?|people\'s)\\b)';
/** Parties elsewhere, such as Germany's Christian Democrats. */
const NOT_US = '(?<!\\b(?:christian|social|liberal|irish|free)\\s)';
const PARTY_WORDS: ReadonlyArray<[FieldParty, RegExp]> = [
  ['D', new RegExp(`\\b${NOT_US}(?:democrats?|democratic|dems?|dnc)\\b${NOT_PARTY}`, 'gi')],
  ['R', new RegExp(`\\b${NOT_US}(?:republicans?|gop|rnc)\\b${NOT_PARTY}`, 'gi')],
];

/** Parties the words name. A capital is needed: "a democratic vote" is not about the party. */
export function partiesInWords(text: string): FieldParty[] {
  return PARTY_WORDS.filter(([, pattern]) => [...text.matchAll(pattern)].some(([word]) => /^[A-Z]/.test(word))).map(([party]) => party);
}

/** The parties of the people matched, or, with nobody matched, the one party the words name. Unique, in the order D, R, O. */
export function partiesOf(article: ArticleText, matched: readonly NewsPerson[]): FieldParty[] {
  if (matched.length > 0) return (['D', 'R', 'O'] as const).filter((party) => matched.some((person) => person.party === party));
  const named = partiesInWords(`${article.headline}\n${article.snippet ?? ''}`);
  return named.length === 1 ? named : [];
}

/**
 * Sorts an article by rules alone (docs/plans/news_feature_planning.md 4.4). Bump LABEL_RULES_VERSION with every change
 * here or in match.ts, and measure it with `npm run check:news-labels`.
 *
 * An article is about the race when one sentence mentions "2028", or running for president, and nothing beside those
 * words says they mean something else: another year, another office, another country, the Olympics.
 */
import type { NormalizedArticle } from '../../services/news/normalize.js';
import { guessTopic, looksPolitical } from '../../services/news/stories.js';
import type { FieldParty } from '../presidential-field/contracts.js';
import { fromDbTopic, type NewsPerson, type NewsTopicKey, type Relation } from './contracts.js';
import { matchPeople, partiesInWords, partiesOf, type ArticleText } from './match.js';

export const LABEL_RULES_VERSION = 'election-news-rules-v1';

export interface CodeLabel {
  relation: Relation;
  topic: NewsTopicKey;
  isOpinion: boolean | null;
  people: NewsPerson[];
  parties: FieldParty[];
}

const re = (source: string, flags = 'i') => new RegExp(source, flags);
/** Up to n words, with the space or punctuation after each. */
const upTo = (n: number) => `(?:[\\w.'&]+[\\s,-]+){0,${n}}`;

const YEAR_2028 = /(?<![,.\d$])\b2028(?:ers?)?\b|(?<!\w)'28(?:ers?)?\b/gi;

const TO_BE_PRESIDENT = "(?:the\\s+)?(?:u\\.?s\\.?\\s+)?(?:president|presidency|white house|oval office)\\b";
/** Running for president, in words that need no year. "Ran for president" is left out: it is nearly always the past. */
const RUNNING = re([
  '(?<!\\bvice[\\s-])\\bpresidential[\\s-]+(?:primary|primaries|(?:(?:primary|general|nominating)\\s+)?(?:elections?|debates?|contests?|race|campaigns?|ballot|field|calendar)|exploratory committee|bids?|runs?|candidates?|candidacy|candidacies|nominees?|nomination|contenders?|hopefuls?|aspirants?|ambitions?|aspirations?|ticket|caucus(?:es)?|contention|polls?|polling|prospects?|speculation|buzz|chatter|odds|match-?ups?|front-?runners?|sweepstakes|cycle)\\b',
  `\\b(?:run|runs|running|candidates?|candidacy|campaigns?|campaigning|bids?|nominees?|nomination|contenders?|hopefuls?)\\s+for\\s+${TO_BE_PRESIDENT}`,
  '\\bseek(?:s|ing)?\\s+the\\s+(?:presidency|white house|oval office)\\b',
  '\\bwhite house[\\s-]+(?:bids?|runs?|race(?!\\s+relations)|hopefuls?|contenders?|ambitions?|aspirations?|candidates?|candidacy|campaign(?!\\s+(?:to|against|for|on)\\b)|contest|prospects?|speculation|buzz)\\b',
  "\\biowa(?:'s)?\\s+(?:(?:democratic|republican|gop|presidential)\\s+)?caucus(?:es)?\\b",
  "\\bnew hampshire(?:'s)?\\s+(?:first-in-the-nation\\s+)?(?:(?:democratic|republican|gop|presidential)\\s+)?primary\\b",
  '\\bfirst-in-the-nation\\s+(?:primary|caucus(?:es)?)\\b',
  '\\bearly(?:[\\s-](?:primary|nominating)|-voting)\\s+states?\\b',
  '\\bnext\\s+(?:democratic|republican|gop)\\s+nominee\\b',
  "\\b(?:front-?runners?|favou?rites?|contenders?)\\s+for\\s+(?:the|their|his|her)\\s+(?:(?:democratic|republican|gop|party's)\\s+)?nomination\\b",
  '\\b(?:win|wins|winning|seek|seeks|seeking)\\s+the\\s+(?:democratic|republican|gop)\\s+nomination\\b',
].join('|'), 'gi');

/* What the words beside a mention can say. "Before" patterns end at the mention, "after" patterns start there. */

const OFFICE = "(?:(?:u\\.?s\\.?\\s+)?senat(?:e|or)|(?<!white )house|congress(?:ional|man|woman)?|governor(?:'s|ship)?|gubernatorial|mayor(?:al|'s)?|attorney general|legislat(?:ive|ure)|statewide|city council|school (?:board|district)|sheriff|down-?ballot|re-?election)";
const OTHER_OFFICE = re(`\\b${OFFICE}\\b`);
const CONTEST = '(?:race|bid|seat|run|primary|primaries|election|campaign|contest|nominees?|nomination|candidates?|majority|map|cycle|convention)s?';
const PARTY_ADJECTIVES = '(?:(?:democratic|republican|gop|independent|third-party|libertarian|green|party|major-party)\\s+)*';

const OTHER_OFFICE_AFTER = re(`^\\s+(?:${upTo(3)}${OFFICE}\\s+(?:in\\s+\\w+\\s+)?${CONTEST}\\b|re-?election\\b|[^,;:]{0,30}\\bfor\\s+(?:the\\s+|an?\\s+)?(?:\\w+\\s+)?${OFFICE}\\b)`);
const OTHER_OFFICE_BEFORE = re(`(?:\\bre-?election|\\bfor\\s+(?:the\\s+|an?\\s+)?(?:\\w+\\s+)?${OFFICE}|\\b${OFFICE}\\s+${CONTEST})\\b[^,;:]{0,20}\\b(?:in|for|until|by)\\s+(?:november\\s+)?$`);
const OTHER_EVENT = "(?:olympi\\w+|paralympi\\w+|summer games|games|world cup|euros?|copa am[eé]rica|budgets?|fiscal|season|graduates?|nfl|nba|mlb|draft|bonds?|targets?|goals?|deadlines?|recruit\\w*|model year|world series|super bowl)";
const OTHER_EVENT_AFTER = re(`^(?:[-–/]\\d|[\\s-]+${upTo(2)}${OTHER_EVENT}\\b)`);
const OTHER_EVENT_BEFORE = re(`(?:\\b(?:class of|la|l\\.a\\.|los angeles|euro|fy|fiscal(?: year)?)|\\b${OTHER_EVENT}\\s+(?:in|for|of))[\\s-]+$`);
const OTHER_EVENT_NEAR = /\b(?:olympi\w+|paralympi\w+|la ?28|world cup|budgets?|fiscal)\b/i;
const RACE_AFTER = re(`^[\\s-]+${upTo(3)}(?:race|bids?|runs?|campaigns?|primary|primaries|presidential|president|presidency|white house|nominees?|nomination|nominating|candidates?|candidacy|contenders?|hopefuls?|elections?|caucus(?:es)?|front-?runners?|ambitions?|aspirations?|ticket|speculation|buzz|chatter|match-?ups?|sweepstakes|polls?|polling)\\b`);
/** A date by which something else happens: "by 2028", "in early 2028", "delayed to 2028". */
const DEADLINE_BEFORE = /\b(?:(?:delayed|moved|pushed(?: back)?|postponed|extended) to|by|through|until|till|before|since|from|after|between|beyond|end of|early|late|mid|middle of|spring|summer|fall|winter|january|february|march|april|may|june|july|august|september|october|december)(?:\s+(?:of|in))?[\s-]+$/i;
const IN_BEFORE = /\bin\s+(?:november\s+)?$/i;
const RUN_WORDS = /\b(?:run|runs|running|bid|race|campaign\w*|candidates?|candidacy|president(?:ial|cy)?|white house|nominee|nomination|primary|primaries|caucus\w*|ticket|contenders?|hopefuls?|front-?runners?|match-?ups?|elections?|electable|voters?|(?:back|support|endors|challeng|nominat)(?:e|es|s|ed|ing)?|beats?|wins?|third term|heir|successor|succeed)\b/i;
/** Enough beside "2028", as in "Governor eyes 2028", but not beside "in 2028". */
const RUN_HINTS = /\b(?:trump|biden|obama|eye(?:s|d|ing)|mull(?:s|ed|ing)|rul(?:e|es|ed|ing) out)\b/i;

const PAST_YEAR = '(?:19\\d\\d|20[01]\\d|202[0-4])';
const PAST_BEFORE = re(`(?:\\b(?:19\\d\\d|20(?!28)\\d\\d)(?:'s)?|\\b(?:former|ex|past|previous|last|failed|unsuccessful|losing|doomed|one-?time)|\\b(?:trump|biden|obama|clinton|bush)'s|\\b(?:won|lost|winning|losing|since)\\s+(?:the|his|her|their|a))[\\s-]+${PARTY_ADJECTIVES}$`);
const PAST_AFTER = re(`^(?:[\\s,]+[\\w.'-]+){0,2}?[\\s,]+(?:in|of|from|during|since)\\s+${PAST_YEAR}\\b`);
/** "Running for president of the teachers union", "presidential nominee to lead the Fed". */
const OTHER_POST_AFTER = re("^\\s+of\\s+(?!(?:the\\s+)?(?:united states|u\\.?s\\b|country|nation|america))");
const APPOINTEE_AFTER = re(`^\\s+(?:to|for)\\b(?!\\s+${TO_BE_PRESIDENT})`);

/** Countries that elect their own presidents, and names that stand for them. Mexico needs a check for New Mexico; Georgia and Jordan are left out. */
const ELSEWHERE = "(?:argentin\\w+|austria\\w*|belarus\\w*|bolivia\\w*|brazil\\w*|bulgaria\\w*|cameroon\\w*|chile\\w*|chinese|china|colombia\\w*|congo\\w*|costa rica\\w*|croatia\\w*|cypr(?:us|iot)|czech\\w*|dominican\\w*|ecuador\\w*|egypt\\w*|el salvador|salvadoran|filipino|finland|finnish|france|french|german\\w*|ghana\\w*|greek|greece|guatemala\\w*|hait(?:i|ian)|hondura\\w+|iceland\\w*|indonesia\\w*|iran\\w*|iraq\\w*|ireland|irish|israel\\w*|ital(?:y|ian)|ivory coast|ivorian|kenya\\w*|korea\\w*|leban(?:on|ese)|lithuania\\w*|malawi\\w*|(?<!new )mexic(?:o|an)|moldova\\w*|namibia\\w*|nicaragua\\w*|nigeria\\w*|panama\\w*|paraguay\\w*|peru|peruvian|philippines?|poland|polish|portug(?:al|uese)|romania\\w*|russia\\w*|rwanda\\w*|senegal\\w*|serbia\\w*|slovak\\w*|slovenia\\w*|south africa\\w*|sri lanka\\w*|syria\\w*|taiwan\\w*|tanzania\\w*|tunisia\\w*|turk(?:ey|ish)|uganda\\w*|ukrain\\w+|uruguay\\w*|venezuela\\w*|zambia\\w*|zimbabwe\\w*|duterte|marcos|macron|le pen|lula|bolsonaro|putin|zelensky\\w*)";
const OTHER_BODY = '(?:fifa|ioc|university|college|union|student(?: body)?|club)';
const ELSEWHERE_EARLIER = re(`\\b${ELSEWHERE}\\b`);
const ELSEWHERE_BEFORE = re(`\\b(?:${ELSEWHERE}|(?<!electoral )${OTHER_BODY})(?:'s)?[\\s-]+${upTo(1)}$`);
const ELSEWHERE_AFTER = re(`^(?:[\\s,]+[\\w.'-]+){0,2}?\\s+(?:in|of|for)\\s+(?:the\\s+)?(?:${ELSEWHERE}|${OTHER_BODY})\\b`);

/** Used of any country's election, so these need something American in the text. "Presidential bid" and the like do not. */
const NEEDS_US = /(?:elections?|candidates?|campaigns?|race|nominees?|polls?|polling|ballot|debates?|contests?|ticket)$/i;
const US_WORDS = /\b(?:white house|iowa|new hampshire|south carolina|nevada|trump|biden|(?<!(?:south|latin|central) )americans?|electoral college|united states|2028)\b/i;
const US_LETTERS = /\bU\.?S\b/;

const ABBREVIATION = /\b(?:[A-Z]|Sen|Sens|Gov|Govs|Rep|Reps|Dr|Mr|Mrs|Ms|Jr|Sr|St|vs|No|Jan|Feb|Aug|Sept?|Oct|Nov|Dec|Ariz|Calif|Conn|Fla|Ill|Mass|Mich|Pa|Va|Wis)\.$/;

function sentencesOf(text: string): string[] {
  const sentences: string[] = [];
  let open = '';
  for (const part of text.split(/(?<=[.!?;|])\s+/)) {
    open = open ? `${open} ${part}` : part;
    if (ABBREVIATION.test(part)) continue;
    sentences.push(open);
    open = '';
  }
  return open ? [...sentences, open] : sentences;
}

/** Characters read on each side of a mention. More than any pattern above needs, and a bound on odd text. */
const NEAR = 120;

interface Context { sentence: string; people: number; hasUsParty: boolean; isUs: boolean }

/** With nobody on the list and no U.S. party named, a country anywhere earlier in the sentence is enough. */
function isElsewhere(before: string, after: string, context: Context): boolean {
  if (ELSEWHERE_BEFORE.test(before) || ELSEWHERE_AFTER.test(after)) return true;
  return context.people === 0 && !context.hasUsParty && ELSEWHERE_EARLIER.test(before);
}

function yearMeansRace(year: string, before: string, after: string, context: Context): boolean {
  if (OTHER_EVENT_AFTER.test(after) || OTHER_EVENT_BEFORE.test(before)) return false;
  if (OTHER_OFFICE_AFTER.test(after) || OTHER_OFFICE_BEFORE.test(before)) return false;
  if (isElsewhere(before, after, context)) return false;
  if (RACE_AFTER.test(after)) return true;
  if (DEADLINE_BEFORE.test(before) || OTHER_EVENT_NEAR.test(context.sentence)) return false;
  // "In 2028" dates anything. "In '28" is how people talk about elections.
  if (IN_BEFORE.test(before) && !year.startsWith("'")) return RUN_WORDS.test(context.sentence);
  return context.people > 0 || context.hasUsParty || RUN_WORDS.test(context.sentence) || RUN_HINTS.test(context.sentence);
}

function wordsMeanRace(words: string, before: string, after: string, context: Context): boolean {
  if (PAST_BEFORE.test(before) || PAST_AFTER.test(after)) return false;
  if (OTHER_POST_AFTER.test(after) && /president$/i.test(words)) return false;
  if (/nomin\w+$/i.test(words) && APPOINTEE_AFTER.test(after)) return false;
  // States and parties choose people for other offices too.
  if (/(?:primary|nomination)$/i.test(words) && !/presidential/i.test(words) && OTHER_OFFICE.test(context.sentence) && !/president/i.test(context.sentence)) return false;
  return (context.isUs || !NEEDS_US.test(words)) && !isElsewhere(before, after, context);
}

function isAboutRace(parts: readonly string[], people: number): boolean {
  const text = parts.join('\n');
  const isUs = people > 0 || US_WORDS.test(text) || US_LETTERS.test(text) || partiesInWords(text).length > 0;
  return parts.flatMap(sentencesOf).some((sentence) => {
    const context: Context = { sentence, people, hasUsParty: partiesInWords(sentence).length > 0, isUs };
    const around = (match: RegExpMatchArray): [string, string] => {
      const end = match.index! + match[0].length;
      return [sentence.slice(Math.max(0, match.index! - NEAR), match.index), sentence.slice(end, end + NEAR)];
    };
    return [...sentence.matchAll(YEAR_2028)].some((match) => yearMeansRace(match[0], ...around(match), context))
      || [...sentence.matchAll(RUNNING)].some((match) => wordsMeanRace(match[0], ...around(match), context));
  });
}

const OPINION = /^\W*(?:opinion|editorial|op-ed|commentary|guest (?:essay|column)|letters? to the editor)\b(?:\s*[|:\])]|\s*[–—]|\s+-)|(?:[|([–—]|\s-)\s*(?:opinion|editorial|op-ed|commentary)\W*$/i;

/** The same check Top stories uses, which reads whole stories. */
function readsAsPolitics({ headline, snippet }: ArticleText): boolean {
  const lead: NormalizedArticle = { id: '', url: '', headline, snippet, outlet: '', outletDomain: '', publishedAt: new Date(0), queries: [] };
  return looksPolitical({ id: '', lead, articles: [lead], outletCount: 1, latestAt: lead.publishedAt, queryHits: 0 });
}

export function labelArticle(article: ArticleText, people: readonly NewsPerson[]): CodeLabel {
  const matched = matchPeople(article, people);
  const parts = [article.headline, article.snippet ?? ''].map((part) => part.replace(/[‘’ʼ]/g, "'"));
  const relation: Relation = isAboutRace(parts, matched.length) ? 'ABOUT'
    : matched.length > 0 && readsAsPolitics(article) ? 'MAYBE' : 'NOT_RELATED';
  const topic = fromDbTopic(guessTopic(article.headline));
  return {
    relation,
    // "Another White House run" is a campaign story, and so is "Vance eyes 2028".
    topic: relation === 'ABOUT' && (topic === 'white_house' || topic === 'other') ? 'campaign' : topic,
    // Null, not false: code reads what the headline says about itself and has not judged the article.
    isOpinion: OPINION.test(article.headline) ? true : null,
    people: matched,
    parties: partiesOf(article, matched),
  };
}

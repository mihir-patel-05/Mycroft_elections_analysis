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
import { hasUnclearName, matchPeople, partiesInWords, partiesOf, type ArticleText } from './match.js';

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

/** Every form for both parties, so swapping the parties can't change a label. */
const PARTY = '(?:democratic|democrats?|dems?|republicans?|gop)';
const TO_BE_PRESIDENT = "(?:the\\s+)?(?:u\\.?s\\.?\\s+)?(?:president|presidency|white house|oval office)\\b";
/** Running for president, in words that need no year. "Ran for president" is left out: it is nearly always the past. */
const RUNNING = re([
  '(?<!\\bvice[\\s-])\\bpresidential[\\s-]+(?:primary|primaries|(?:(?:primary|general|nominating)\\s+)?(?:elections?|debates?|contests?|race|campaigns?|ballot|field|calendar)|exploratory committee|bids?|runs?|candidates?|candidacy|candidacies|nominees?|nomination|contenders?|hopefuls?|aspirants?|ambitions?|aspirations?|ticket|caucus(?:es)?|contention|polls?|polling|prospects?|speculation|buzz|chatter|odds|match-?ups?|front-?runners?|sweepstakes|cycle)\\b',
  `\\b(?:run|runs|running|candidates?|candidacy|campaigns?|campaigning|bids?|nominees?|nomination|contenders?|hopefuls?|exploratory committee|race)\\s+for\\s+${TO_BE_PRESIDENT}`,
  "\\b(?:files?|filed)\\s+for\\s+president\\b(?!')",
  '\\bey(?:es|ed|eing)\\s+(?:the\\s+)?(?:presidency|white house)(?=\\s*(?:$|[^\\w\\s])|\\s+(?:after|as|in)\\b)',
  `\\b(?:endors(?:e|es|ed|ing)|back(?:s|ed|ing)?)\\s+${upTo(4)}for president\\b(?!')`,
  '\\bseek(?:s|ing)?\\s+the\\s+(?:presidency|white house|oval office)\\b',
  '\\bwhite house[\\s-]+(?:bids?|runs?|race(?!\\s+relations)|hopefuls?|contenders?|ambitions?|aspirations?|candidates?|candidacy|campaign(?!\\s+(?:to|against|for|on)\\b)|contest|prospects?|speculation|buzz)\\b',
  `\\biowa(?:'s)?\\s+(?:(?:${PARTY}|presidential)\\s+)?caucus(?:es)?\\b`,
  `\\bnew hampshire(?:'s)?\\s+(?:first-in-the-nation\\s+)?(?:(?:${PARTY}|presidential)\\s+)?primary\\b`,
  '\\bfirst-in-the-nation\\s+(?:primary|caucus(?:es)?)\\b',
  '\\bearly(?:[\\s-](?:primary|nominating)|-voting)\\s+states?\\b',
  '\\bearly[\\s-]states?\\s+calendar\\b',
  `\\bnext\\s+${PARTY}\\s+nominee\\b`,
  `\\b(?:front-?runners?|favou?rites?|contenders?)\\s+for\\s+(?:the|their|his|her)\\s+(?:(?:${PARTY}|party's)\\s+)?nomination\\b`,
  `\\b(?:win|wins|winning|seek|seeks|seeking)\\s+the\\s+${PARTY}\\s+nomination\\b`,
].join('|'), 'gi');

/* What the words beside a mention can say. "Before" patterns end at the mention, "after" patterns start there. */

const RACE_WORDS = 'race|bids?|campaigns?|campaigning|primary|primaries|presidential|presidency|nominees?|nomination|nominating|nominate|candidates?|candidacy|contenders?|hopefuls?|elections?|caucus(?:es)?|front-?runners?|ticket|match-?ups?';
const RACE = `(?:${RACE_WORDS}|runs?|president|white house|contest|field|ambitions?|aspirations?|endorsements?|speculation|buzz|chatter|talk|sweepstakes|polls?|polling)`;
const RACE_AFTER = re(`^[\\s-]+${upTo(3)}${RACE}\\b`);

const OFFICE = "(?:(?:u\\.?s\\.?\\s+)?senat(?:e|or)|(?<!white )house|congress(?:ional|man|woman)?|governor(?:'s|ship)?|gubernatorial|mayor(?:al|'s)?|attorney general|secretary of state|clerk|legislat(?:ive|ure)|statewide|city council|school (?:board|district)|sheriff|down-?ballot|re-?election)";
/** A secretary of state or a clerk also sets the date of the presidential primary. */
const OTHER_OFFICE = re(`\\b(?!secretary|clerk)${OFFICE}\\b`);
const CONTEST = '(?:race|bid|seat|run|primary|primaries|election|campaign|contest|nominees?|nomination|candidates?|majority|map|cycle|convention)s?';
const FOR_OFFICE = `\\bfor\\s+(?:the\\s+|an?\\s+)?(?:\\w+\\s+)?${OFFICE}`;
/** "2028 Senate race", but not "2028 hopefuls campaign for Senate candidates". */
const OTHER_OFFICE_AFTER = re(`^\\s+(?!(?:${PARTY}\\s+)?(?:(?:hopefuls?|contenders?)(?!\\s+for)|(?:democrats|republicans)\\s+(?:campaign|stump|rally))\\b)(?:${upTo(3)}${OFFICE}\\s+(?:in\\s+\\w+\\s+)?${CONTEST}\\b|re-?election\\b|[^,;:]{0,30}${FOR_OFFICE}\\b)`);
const OTHER_OFFICE_BEFORE = re(`(?:\\bre-?election|${FOR_OFFICE}|\\b${OFFICE}\\s+${CONTEST}|\\bterm\\s+as\\s+${OFFICE}|\\bspecial\\s+election)\\b(?:\\s+in\\s+[\\w.]+(?:\\s+[\\w.]+)?)?(?:[^,;:]{0,20}\\b(?:in|for|until|by)\\s+(?:november\\s+)?|\\s+)$`);
/** Challenging someone in office. It is the race when they are on the list, or the sentence says president. */
const CHALLENGE_BEFORE = re(`\\bchalleng(?:e|es|ing)\\s+${upTo(4)}(?:in|for)\\s+$`);
const CHALLENGE_AFTER = re(`^\\s+(?:${PARTY}\\s+)?(?:primary\\s+)?(?:challengers?|challenge|opponents?)\\b`);
const CHALLENGE_NEAR = re(`\\b(?:unseat|run(?:s|ning)?\\s+against)\\s+${upTo(2)}(?:sen|senator|rep|representative|congress(?:man|woman)|gov|governor|incumbent)\\b`);

const OTHER_EVENT = "(?:olympi\\w+|paralympi\\w+|summer games|games|world cup|euros?|copa am[eé]rica|budgets?|fiscal|season|graduates?|nfl|nba|mlb|draft|bonds?|targets?|goals?|deadlines?|recruit\\w*|model year|world series|super bowl|pickups?|ballot (?:measures?|questions?|initiatives?))";
/** "2028 Summer Olympics", but not "2028 primary season". */
const OTHER_EVENT_AFTER = re(`^(?:[-–/]\\d|[\\s-]+(?:(?!${RACE}\\b)[\\w.'&]+[\\s-]+){0,2}${OTHER_EVENT}\\b)`);
const OTHER_EVENT_BEFORE = re(`(?:\\b(?:class of|la|l\\.a\\.|los angeles|euro|fy|fiscal(?: year)?)|\\b${OTHER_EVENT}\\s+${upTo(2)}(?:in|for|of))[\\s-]+$`);
const OTHER_EVENT_NEAR = /\b(?:olympi\w+|paralympi\w+|la ?28|world cup)\b/i;

/** When something else ends or is due: "by 2028", "delayed to 2028". */
const DEADLINE_BEFORE = /\b(?:(?:delayed|moved|pushed(?: back)?|postponed|extended|runs?) to|by|through|until|till|since|from|between|beyond|(?:end|middle) of|mid)[\s-]+$/i;
/** "In 2028", "early 2028": a date, which anything can have. */
const DATE_BEFORE = /\b(?:in|before|after|early|late|spring|summer|fall|winter|january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+(?:of|in))?[\s-]+$/i;
/** Enough beside any 2028 but a deadline. */
const RACE_NEAR = re([
  '\\b(?:run|runs|running)\\b(?!\\s+(?:to|through|until|out|dry)\\b)',
  `\\b(?:${RACE_WORDS}|electable|endors(?:e|es|ed|ing)|superdelegates|third term|heir|successor|succeed)\\b`,
  "\\b(?:president|white house)\\s+in\\s+(?:november\\s+)?(?:20|')28",
  '\\b(?:iowa|new hampshire|nevada|south carolina|michigan|states?)\\b.*\\b(?:go|goes|going|be|votes?)\\s+first\\b',
].join('|'));
/** Enough beside a date when the sentence names someone on the list, or a party, and isn't about a law, a plan or a term. */
const STANDING_NEAR = re([
  '\\b(?:ahead|trail(?:s|ing)?|polls?|polling|surveys?|odds|chances|prospects|voters?|donors?|super pac|decisions?|decid(?:e|es|ing)|wins?|winning|beats?|challeng(?:e|es|ing)|back(?:s|ed|ing)?|support(?:s|ed|ing)?|favou?rites?|strongest|(?:top|right|wrong|best) choice|picks?|new face|standard-?bearer|calendar|crowded field)\\b',
  `\\b(?:leads?|tops?)\\s+(?:(?:the|other|all)\\s+)?(?:${PARTY}|field)\\b`,
  '\\b(?:go|goes|going|be|votes?)\\s+first\\b',
].join('|'));
const POLICY_NEAR = /\b(?:tax(?:es)?|credits?|bills?|laws?|rules?(?!\s+out)|budgets?|funding|programs?|plans?(?!\s+to\s+(?:beat|win|run))|terms?|medicaid|medicare|social security)\b/i;
/** With nobody named, "eyes 2028" is someone thinking of running, and "eyes 2028 launch" is a company. */
const EYES_BEFORE = /\b(?:ey(?:es|ed|eing)|mull(?:s|ed|ing)|weigh(?:s|ed|ing)|rul(?:es|ed|ing) out|decide|shape)\s+$/i;
const NOTHING_AFTER = /^\s*(?:$|[^\w\s])/;
const PRESIDENTS = /\b(?:trump|biden|obama)\b(?!\s+admin)/i;

const PAST_YEAR = '(?:19\\d\\d|20[01]\\d|202[0-4])';
const PAST_BEFORE = re(`(?:\\b(?:19\\d\\d|20(?!28)\\d\\d)(?:'s)?|\\b(?:former|ex|past|previous|last|failed|unsuccessful|losing|doomed|one-?time)|\\b(?:trump|biden|obama|clinton|bush)'s|\\b(?:won|lost|winning|losing|since)\\s+(?:the|his|her|their|a))[\\s-]+(?:(?:${PARTY}|independent|third-party|libertarian|green|party|major-party)\\s+)*$`);
const PAST_AFTER = re(`^(?:[\\s,]+[\\w.'-]+){0,2}?[\\s,]+(?:in|of|from|during|since)\\s+${PAST_YEAR}\\b`);
/** "Running for president of the teachers union", "presidential nominee to lead the Fed". */
const OTHER_POST_AFTER = re("^\\s+of\\s+(?!(?:the\\s+)?(?:united states|u\\.?s\\b|country|nation|america))");
const APPOINTEE_AFTER = re(`^\\s+(?:to|for)\\b(?!\\s+${TO_BE_PRESIDENT})`);

/** Countries that elect their own presidents. Mexico needs a check for New Mexico; Georgia and Jordan are left out. */
const COUNTRY = "(?:argentin\\w+|austria\\w*|belarus\\w*|bolivia\\w*|brazil\\w*|bulgaria\\w*|cameroon\\w*|chile\\w*|colombia\\w*|congo\\w*|costa rica\\w*|croatia\\w*|cypr(?:us|iot)|czech\\w*|dominican\\w*|ecuador\\w*|egypt\\w*|el salvador|salvadoran|filipino|finland|finnish|france|french|german\\w*|ghana\\w*|greek|greece|guatemala\\w*|hait(?:i|ian)|hondura\\w+|iceland\\w*|indonesia\\w*|iran\\w*|iraq\\w*|ireland|irish|ital(?:y|ian)|ivory coast|ivorian|kenya\\w*|korea\\w*|leban(?:on|ese)|lithuania\\w*|malawi\\w*|(?<!new )mexic(?:o|an)|moldova\\w*|namibia\\w*|nicaragua\\w*|nigeria\\w*|panama\\w*|paraguay\\w*|peru|peruvian|philippines?|poland|polish|portug(?:al|uese)|romania\\w*|rwanda\\w*|senegal\\w*|serbia\\w*|slovak\\w*|slovenia\\w*|south africa\\w*|sri lanka\\w*|syria\\w*|taiwan\\w*|tanzania\\w*|tunisia\\w*|turk(?:ey|ish)|uganda\\w*|uruguay\\w*|venezuela\\w*|zambia\\w*|zimbabwe\\w*)";
/** Countries that American candidates argue about. */
const ISSUE_COUNTRY = '(?:chinese|china|israel\\w*|russia\\w*|ukrain\\w+)';
const LEADER = '(?:duterte|marcos|macron|le pen|lula|bolsonaro|putin|zelensky\\w*)';
const ELSEWHERE = `(?:${COUNTRY}|${ISSUE_COUNTRY}|${LEADER})`;
const OTHER_BODY = '(?:fifa|ioc|university|college|union|student(?: body)?|club)';
/** "FIFA presidential election", but not "Union launches 2028 endorsement process". */
const OTHER_BODY_BEFORE = re(`\\b(?<!electoral )${OTHER_BODY}(?:'s)?[\\s-]+(?:(?:next|new|\\d{4})\\s+)?$`);
const ELSEWHERE_BEFORE = re(`\\b(?:(?:${COUNTRY}|${LEADER})(?:'s)?[\\s-]+${upTo(1)}|${ISSUE_COUNTRY}(?:'s)?[\\s-]+)$`);
const ELSEWHERE_AFTER = re(`^(?:[\\s,]+[\\w.'-]+){0,2}?\\s+(?:in|of|for)\\s+(?:the\\s+)?(?:${ELSEWHERE}|${OTHER_BODY})\\b`);
const ELSEWHERE_EARLIER = re(`\\b${ELSEWHERE}\\b`);
/** What is left when a country is only an issue in the U.S. race: "Iran war looms over the 2028 race". */
const COUNTRY_EARLIER = re(`\\b(?:${LEADER}|${COUNTRY}(?!\\s+(?:war|conflict|strikes?|deal|aid|policy|tariffs?)))\\b`);
const LEADER_EARLIER = re(`\\b${LEADER}\\b`);
const PARTY_AFTER = re(`^\\s+${PARTY}\\b`);

/** Used of any country's election, so these need something American in the text. "Presidential bid" and the like do not. */
const NEEDS_US = /(?:elections?|candidates?|campaigns?|race|nominees?|polls?|polling|ballot|debates?|contests?|ticket)$/i;
const US_NAMES = /\b(?:white house|iowa|new hampshire|south carolina|nevada|trump|biden|(?<!(?:south|latin|central) )americans?|electoral college|united states)\b/i;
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
function isElsewhere(before: string, after: string, context: Context, earlier: RegExp): boolean {
  if (ELSEWHERE_BEFORE.test(before) || ELSEWHERE_AFTER.test(after)) return true;
  return context.people === 0 && !context.hasUsParty && earlier.test(before);
}

function yearMeansRace(year: string, before: string, after: string, context: Context): boolean {
  const { sentence, people, hasUsParty } = context;
  if (OTHER_EVENT_AFTER.test(after) || OTHER_EVENT_BEFORE.test(before)) return false;
  if (OTHER_OFFICE_AFTER.test(after) || OTHER_OFFICE_BEFORE.test(before)) return false;
  if (people === 0 && !/\bpresident|white house/i.test(sentence) && (CHALLENGE_BEFORE.test(before) || CHALLENGE_AFTER.test(after) || CHALLENGE_NEAR.test(sentence))) return false;
  if (!PARTY_AFTER.test(after) && (OTHER_BODY_BEFORE.test(before) || isElsewhere(before, after, context, US_NAMES.test(sentence) ? LEADER_EARLIER : COUNTRY_EARLIER))) return false;
  if (RACE_AFTER.test(after)) return true;
  if (DEADLINE_BEFORE.test(before) || OTHER_EVENT_NEAR.test(sentence)) return false;
  if (RACE_NEAR.test(sentence)) return true;
  const named = people > 0 || hasUsParty;
  // "In '28" is how people talk about elections.
  if (DATE_BEFORE.test(before) && !year.startsWith("'")) return named && STANDING_NEAR.test(sentence) && !POLICY_NEAR.test(sentence);
  return named || PRESIDENTS.test(sentence) || (EYES_BEFORE.test(before) && NOTHING_AFTER.test(after));
}

function wordsMeanRace(words: string, before: string, after: string, context: Context): boolean {
  if (PAST_BEFORE.test(before) || PAST_AFTER.test(after)) return false;
  if (OTHER_POST_AFTER.test(after) && /president$/i.test(words)) return false;
  if (/nomin\w+$/i.test(words) && APPOINTEE_AFTER.test(after)) return false;
  // "Teachers union endorses Example for president": the union is not what holds the election.
  if (OTHER_BODY_BEFORE.test(before) && !/^(?:endors|back)/i.test(words)) return false;
  // States and parties choose people for other offices too.
  if (/(?:primary|nomination)$/i.test(words) && !/presidential/i.test(words) && OTHER_OFFICE.test(context.sentence) && !/president/i.test(context.sentence)) return false;
  return (context.isUs || !NEEDS_US.test(words)) && !isElsewhere(before, after, context, ELSEWHERE_EARLIER);
}

function isAboutRace(parts: readonly string[], people: number): boolean {
  const text = parts.join('\n');
  const isUs = people > 0 || US_NAMES.test(text) || /\b2028\b/.test(text) || US_LETTERS.test(text) || partiesInWords(text).length > 0;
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
    parties: matched.length === 0 && hasUnclearName(article) ? [] : partiesOf(article, matched),
  };
}

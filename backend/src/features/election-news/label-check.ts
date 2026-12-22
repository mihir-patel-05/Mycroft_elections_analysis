/**
 * Measures the label rules against articles marked by hand (docs/plans/news_feature_planning.md 4.4). Pure: which
 * articles to mark, the spreadsheet they go in, and the score. The command is scripts/check-news-labels.ts.
 */
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import type { FieldParty } from '../presidential-field/contracts.js';
import { NewsPersonSchema, RelationSchema, type NewsPerson, type Relation } from './contracts.js';
import { isSearchFor, type ArticleText } from './match.js';

export interface CheckArticle extends ArticleText { id: string; outlet: string; url: string; publishedAt: Date }

/* ----------------------------------------- choosing ----------------------------------------- */

export const GROUPS = ['Democratic', 'Republican', 'Overall'] as const;
/** The searches that found an article: one party's, or only those about the race as a whole. */
export type Group = (typeof GROUPS)[number];

function searchParty(query: string, people: readonly NewsPerson[]): FieldParty | null {
  const person = people.find((entry) => isSearchFor(query, entry));
  if (person) return person.party;
  return /\bdemocratic\b/i.test(query) ? 'D' : /\brepublican\b/i.test(query) ? 'R' : null;
}

/** An article both parties' searches found goes to one of them by its id, a hash, so neither side gets more of them. */
export function groupOf(article: Pick<CheckArticle, 'id' | 'queries'>, people: readonly NewsPerson[]): Group {
  const parties = new Set(article.queries.map((query) => searchParty(query, people)));
  if (parties.has('D') && parties.has('R')) return parseInt(article.id.slice(0, 8), 16) % 2 === 0 ? 'Democratic' : 'Republican';
  return parties.has('D') ? 'Democratic' : parties.has('R') ? 'Republican' : 'Overall';
}

/** Spread over the whole time, not only the newest. */
function spread<T extends { publishedAt: Date }>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  const ordered = [...items].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime());
  return Array.from({ length: count }, (_, index) => ordered[Math.floor(((index + 0.5) * ordered.length) / count)]);
}

export interface Sample { chosen: Array<{ article: CheckArticle; group: Group }>; counts: Record<Group, { chosen: number; available: number; wanted: number }> }

/** Half of `size` from each party's searches. Overall searches add up to a quarter more, and are scored apart. */
export function chooseSample(articles: readonly CheckArticle[], people: readonly NewsPerson[], size: number): Sample {
  const wanted: Record<Group, number> = { Democratic: Math.floor(size / 2), Republican: Math.floor(size / 2), Overall: Math.floor(size / 4) };
  const counts = {} as Sample['counts'];
  const chosen = GROUPS.flatMap((group) => {
    const pool = articles.filter((article) => groupOf(article, people) === group);
    const picked = spread(pool, wanted[group]);
    counts[group] = { chosen: picked.length, available: pool.length, wanted: wanted[group] };
    return picked.map((article) => ({ article, group }));
  });
  // Ids are hashes, so this mixes the groups and the days: nobody marks one party's articles first and tires on the other's.
  return { chosen: chosen.sort((a, b) => a.article.id.localeCompare(b.article.id)), counts };
}

/* --------------------------------------- the spreadsheet --------------------------------------- */

const MARK_COLUMN = 'mark_about_maybe_not';
const COLUMNS = [MARK_COLUMN, 'headline', 'summary', 'outlet', 'published', 'link', 'searches', 'group', 'id'] as const;

// A cell that starts like a formula gets an apostrophe, and so does one that already looks quoted, so reading undoes exactly this.
const quoted = (value: string) => (/^'*[=+\-@\t\r]/.test(value) ? `'${value}` : value);
const unquoted = (value: string) => (/^'+[=+\-@\t\r]/.test(value) ? value.slice(1) : value);

/** What to mark by hand. Our own label is left out, so it can't sway whoever marks it. */
export function toMarkingCsv(chosen: Sample['chosen']): string {
  const rows = chosen.map(({ article, group }) => [
    '', article.headline, article.snippet ?? '', article.outlet, article.publishedAt.toISOString(), article.url, JSON.stringify(article.queries), group, article.id,
  ]);
  const lines = [[...COLUMNS], ...rows].map((row) => row.map((value) => `"${quoted(value).replace(/"/g, '""')}"`).join(','));
  // Excel reads accents and curly quotes correctly only with this mark at the start.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export interface MarkedArticle extends ArticleText { id: string; group: Group; /** Null when nobody marked it. */ mark: Relation | null }

const MARKS: Record<string, Relation> = { about: 'ABOUT', maybe: 'MAYBE', not: 'NOT_RELATED' };

export function readMarkingCsv(csv: string): MarkedArticle[] {
  const [header = [], ...rows] = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true }) as string[][];
  const missing = COLUMNS.filter((column) => !header.includes(column));
  if (missing.length > 0) throw new Error(`The file has no column named ${missing.join(', ')}. Save it as comma-separated CSV with its first row unchanged`);
  return rows.filter((row) => row.some((value) => value.trim() !== '')).map((row, index) => {
    const cell = (column: (typeof COLUMNS)[number]) => unquoted(row[header.indexOf(column)] ?? '');
    const where = `Article ${index + 1} ("${cell('headline').slice(0, 60)}")`;
    const written = cell(MARK_COLUMN).trim().toLowerCase();
    if (written && !Object.hasOwn(MARKS, written)) throw new Error(`${where} is marked "${written}". Use about, maybe or not, or leave it empty`);
    const group = GROUPS.find((name) => name === cell('group'));
    if (!group) throw new Error(`${where} has the group "${cell('group')}". It must be ${GROUPS.join(', ')}`);
    let queries: string[];
    try {
      queries = z.array(z.string()).parse(JSON.parse(cell('searches')));
    } catch {
      throw new Error(`${where} has a changed "searches" cell. Export again, or copy that cell from the original file`);
    }
    return { id: cell('id'), group, headline: cell('headline'), snippet: cell('summary') || null, queries, mark: written ? MARKS[written] : null };
  });
}

/** Saved beside the spreadsheet: the list of people to match against, and the labels in use on the day. */
export const ExportDetailsSchema = z.object({
  exportedAt: z.string().datetime(),
  people: z.array(NewsPersonSchema),
  labels: z.record(z.string(), z.object({ relation: RelationSchema, source: z.enum(['CODE', 'AI', 'ADMIN']), version: z.string() }).strict()),
}).strict();
export type ExportDetails = z.infer<typeof ExportDetailsSchema>;

/* ------------------------------------------- the score ------------------------------------------- */

/** The spec's limit: at most 1 in 10 wrong, and at most 1 in 10 missed. */
export const LIMIT = 0.1;
/** With fewer, two mistakes decide the answer. */
export const MIN_MARKED = 20;

export interface Rate { bad: number; of: number; verdict: 'within' | 'over' | 'not enough marked' }
export interface GroupScore {
  name: string;
  marked: number;
  /** Labelled "about the race", and not. */
  wrong: Rate;
  /** Really about the race, and labelled something else. */
  missed: Rate;
}

const rate = (bad: number, of: number): Rate => ({ bad, of, verdict: of < MIN_MARKED ? 'not enough marked' : bad / of > LIMIT ? 'over' : 'within' });

/** Per group, then all of them. `labelOf` gives the label to judge. */
export function scoreLabels(articles: readonly MarkedArticle[], labelOf: (article: MarkedArticle) => Relation): { groups: GroupScore[]; wrong: MarkedArticle[]; missed: MarkedArticle[] } {
  const judged = articles.filter((article) => article.mark !== null).map((article) => ({ article, isAbout: article.mark === 'ABOUT', saidAbout: labelOf(article) === 'ABOUT' }));
  const score = (name: string, rows: typeof judged): GroupScore => ({
    name,
    marked: rows.length,
    wrong: rate(rows.filter((row) => row.saidAbout && !row.isAbout).length, rows.filter((row) => row.saidAbout).length),
    missed: rate(rows.filter((row) => row.isAbout && !row.saidAbout).length, rows.filter((row) => row.isAbout).length),
  });
  return {
    groups: [...GROUPS.map((group) => score(group, judged.filter((row) => row.article.group === group))), score('All', judged)],
    wrong: judged.filter((row) => row.saidAbout && !row.isAbout).map((row) => row.article),
    missed: judged.filter((row) => row.isAbout && !row.saidAbout).map((row) => row.article),
  };
}

const describe = ({ bad, of, verdict }: Rate) => {
  const share = of === 0 ? 'none' : `${bad} of ${of} (${((bad / of) * 100).toFixed(1)}%)`;
  return `${share}, ${verdict === 'over' ? 'over the limit' : verdict === 'within' ? 'within the limit' : `not enough marked (needs ${MIN_MARKED})`}`;
};

export function scoreText(title: string, { groups }: Pick<ReturnType<typeof scoreLabels>, 'groups'>): string {
  return [
    `${title}. Limit: 1 in 10 for each.`,
    ...groups.flatMap((group) => [`  ${group.name} (${group.marked} marked)`, `    Labelled about the race, but not: ${describe(group.wrong)}`, `    About the race, but missed:       ${describe(group.missed)}`]),
  ].join('\n');
}

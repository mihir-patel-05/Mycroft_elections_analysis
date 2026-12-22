#!/usr/bin/env tsx
/**
 * Measure the 2028 news labels against articles marked by hand (docs/plans/news_feature_planning.md 4.4). The rules are
 * in features/election-news/label.ts and match.ts; the scoring is in label-check.ts.
 *
 * 1. Export articles. Half come from each party's searches. Overall searches add up to a quarter more, scored apart.
 * 2. Fill in the first column: about, maybe or not. Rows left empty are skipped. Save it as CSV in the same folder.
 * 3. Score it. Labels are worked out again with today's rules, so a changed rule can be scored without marking again.
 *
 * Usage:
 *   npm run check:news-labels -- --export=200                                        # needs DATABASE_URL; only reads
 *   npm run check:news-labels -- --score=.local/news-labels/<export>/articles.csv    # needs no database
 *
 * Options: --days=30 (how far back to export)
 */
import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { NEWS_CYCLE, RunMetadataSchema, type NewsPerson } from '../features/election-news/contracts.js';
import { chooseSample, ExportDetailsSchema, GROUPS, readMarkingCsv, scoreLabels, scoreText, toMarkingCsv, type ExportDetails, type MarkedArticle } from '../features/election-news/label-check.js';
import { LABEL_RULES_VERSION, labelArticle } from '../features/election-news/label.js';

const OUT_DIR = '.local/news-labels';
const DETAILS_FILE = 'details.json';

class UsageError extends Error {}

function wholeNumber(value: string, option: string, min: number, max: number): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new UsageError(`--${option} must be a whole number from ${min} to ${max}`);
  return number;
}

async function exportArticles(size: number, days: number) {
  // Loaded here so that scoring needs no database.
  const { prisma } = await import('../config/database.js');
  try {
    const now = new Date();
    const rows = await prisma.electionNewsArticle.findMany({
      where: { cycle: NEWS_CYCLE, publishedAt: { gte: new Date(now.getTime() - days * 86_400_000) } },
      include: { labels: { orderBy: { id: 'desc' }, take: 1 } },
      orderBy: { publishedAt: 'asc' },
    });
    if (rows.length === 0) throw new Error(`No articles from the last ${days} days. Run the 2028 news search first`);

    // Everyone searched for by the runs that found these articles, each as the newest run had them.
    const runs = await prisma.ingestionRun.findMany({
      where: { id: { in: [...new Set(rows.map((row) => row.ingestionRunId))] } }, select: { id: true, metadata: true }, orderBy: { startedAt: 'asc' },
    });
    const people = new Map<string, NewsPerson>();
    for (const run of runs) {
      const metadata = RunMetadataSchema.safeParse(run.metadata);
      if (!metadata.success) throw new Error(`Search run ${run.id} has no usable list of who was searched for`);
      for (const person of metadata.data.people) people.set(person.key, person);
    }

    const { chosen, counts } = chooseSample(rows, [...people.values()], size);
    const picked = new Set(chosen.map(({ article }) => article.id));
    const details: ExportDetails = {
      exportedAt: now.toISOString(),
      people: [...people.values()],
      labels: Object.fromEntries(rows.flatMap(({ id, labels: [label] }) => (label && picked.has(id) ? [[id, { relation: label.relation, source: label.source, version: label.version }]] : []))),
    };
    const dir = join(OUT_DIR, now.toISOString().slice(0, 19).replace(/:/g, '-'));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, DETAILS_FILE), JSON.stringify(details, null, 2));
    await writeFile(join(dir, 'articles.csv'), toMarkingCsv(chosen));

    console.log(`${chosen.length} articles from the last ${days} days, by the searches that found them:`);
    for (const group of GROUPS) {
      const { chosen: count, available, wanted } = counts[group];
      console.log(`  ${group.padEnd(11)} ${count} of ${available}${count < wanted ? ` (wanted ${wanted})` : ''}`);
    }
    console.log(`\nFill in the first column with about, maybe or not: ${join(dir, 'articles.csv')}`);
    console.log(`Then: npm run check:news-labels -- --score=${join(dir, 'articles.csv')}`);
  } finally {
    await prisma.$disconnect();
  }
}

async function score(file: string) {
  const articles = readMarkingCsv(await readFile(file, 'utf8'));
  const detailsFile = join(dirname(file), DETAILS_FILE);
  const details = ExportDetailsSchema.parse(JSON.parse(await readFile(detailsFile, 'utf8').catch(() => {
    throw new UsageError(`${detailsFile} is missing. Keep the marked file in the folder it was exported to`);
  })));
  const marked = articles.filter((article) => article.mark !== null);
  console.log(`${marked.length} of ${articles.length} articles are marked.\n`);
  if (marked.length === 0) throw new UsageError('Nothing is marked yet. Fill in the first column with about, maybe or not');

  const result = scoreLabels(marked, (article) => labelArticle(article, details.people).relation);
  console.log(scoreText(`Today's rules (${LABEL_RULES_VERSION})`, result));

  // When AI sorts the articles, its labels are the ones readers see, so compare them on the same marks.
  const byAi = marked.filter((article) => details.labels[article.id]?.source === 'AI');
  if (byAi.length > 0) console.log(`\n${scoreText('AI labels in use when exported', scoreLabels(byAi, (article) => details.labels[article.id].relation))}`);

  const list = (title: string, mistakes: readonly MarkedArticle[]) => {
    if (mistakes.length > 0) console.log(`\n${title}\n${mistakes.map((article) => `  [${article.group}] ${article.headline}`).join('\n')}`);
  };
  list('Labelled about the race, but not:', result.wrong);
  list('About the race, but missed:', result.missed);
}

async function main() {
  const { values } = parseArgs({ options: { export: { type: 'string' }, score: { type: 'string' }, days: { type: 'string', default: '30' } } });
  if (values.export !== undefined && values.score === undefined) return exportArticles(wholeNumber(values.export, 'export', 4, 5000), wholeNumber(values.days, 'days', 1, 365));
  if (values.score && values.export === undefined) return score(values.score);
  throw new UsageError('Use --export=200 to get articles to mark, or --score=<file> to score a marked file');
}

main().catch((error) => {
  console.error(`❌ ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});

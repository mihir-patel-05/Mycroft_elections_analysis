#!/usr/bin/env tsx
/**
 * Loads past election results into `historical_results` (docs/plans/past-results-import.md).
 *
 *   npm run import:past-results -- --all
 *   npm run import:past-results -- --file ../CODE/public/data/past-results/president-2024.json --office president --year 2024
 *
 * A file is the repo's JSON or MIT Election Lab's own CSV. Loading the same file twice changes nothing.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { prisma } from '../config/database.js';
import { providerFetch, ProviderRefusedError } from '../utils/provider-fetch.js';
import { importPastResults, type ImportResult, type PastDataset } from '../features/history/import.js';
import { pastFileFromCsv } from '../features/history/medsl-csv.js';
import { checkPastFile, PAST_OFFICES, parsePastFile, PastFileError, type PastOffice } from '../features/history/past-file.js';

const REPO_FOLDER = 'CODE/public/data/past-results';
const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..', REPO_FOLDER);
const USAGE = `Usage:
  npm run import:past-results -- --all [--dir <folder or web address>]
  npm run import:past-results -- --file <path or web address> --office president|senate|house --year <year>`;

const Dataset = z.object({ years: z.array(z.number().int()), dataset: z.string(), doi: z.url(), version: z.string(), attribution: z.string() });
// President has two datasets: `earlier` is the state file, for the elections before 2000.
const Meta = z.object({ offices: z.object({ president: Dataset.extend({ earlier: Dataset.optional() }), senate: Dataset, house: Dataset }) });
type Offices = z.infer<typeof Meta>['offices'];
const datasetFor = (offices: Offices, office: PastOffice, year: number): PastDataset =>
  (office === 'president' && offices.president.earlier?.years.includes(year) ? offices.president.earlier : offices[office]);

/** The repo's largest file is under 1 MB; the Election Lab's county CSV for every year is tens of MB. */
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 2 * 60_000;
const isUrl = (path: string) => /^https?:\/\//.test(path);

async function readText(path: string) {
  if (!isUrl(path)) return readFile(path, 'utf8');
  // The operator typed this address, so it is its own base. Dataverse sends a download on to its storage host, so any https host may answer.
  const response = await providerFetch(path, { base: path, redirects: 'https', maxBytes: MAX_DOWNLOAD_BYTES, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new PastFileError(`${path} answered ${response.status}. Nothing was written.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  console.log(`Downloaded ${path}\n  SHA-256 ${createHash('sha256').update(bytes).digest('hex')} (compare it with the publisher's, or with an earlier download)`);
  return bytes.toString('utf8');
}

async function readMeta(dir: string) {
  const parsed = Meta.safeParse(JSON.parse(await readText(isUrl(dir) ? `${dir}/meta.json` : join(dir, 'meta.json'))));
  if (!parsed.success) throw new PastFileError(`${dir}/meta.json is not what we expect: ${parsed.error.issues[0].message}`);
  return parsed.data.offices;
}

async function load(path: string, office: PastOffice, year: number, dataset: PastDataset): Promise<ImportResult> {
  const text = await readText(path);
  if (/\.(csv|tab)$/i.test(path)) {
    const { file, version } = pastFileFromCsv(text, office, year);
    const attribution = `MIT Election Data and Science Lab, ${dataset.dataset}, Harvard Dataverse, version ${version}.`;
    return importPastResults(prisma, checkPastFile(file, { office, year }), { ...dataset, version, attribution }, { text, storageKey: `dataverse:${basename(path)}`, contentType: 'text/csv' });
  }
  return importPastResults(prisma, parsePastFile(text, { office, year }), dataset, { text, storageKey: `git:${REPO_FOLDER}/${basename(path)}`, contentType: 'application/json' });
}

const n = (value: number) => value.toLocaleString('en-US');

function print(result: ImportResult) {
  const changes = result.unchanged === result.read && result.removed === 0
    ? 'nothing changed'
    : `${n(result.inserted)} inserted, ${n(result.updated)} updated, ${n(result.removed)} removed, ${n(result.unchanged)} unchanged`;
  const totals = Object.entries(result.totals).map(([level, total]) => `${n(total.votes)} votes by ${level.toLowerCase()}${total.noCount ? ` (${total.noCount} with no count)` : ''}`);
  console.log(`  ${result.office} ${result.year}: ${n(result.read)} rows read, ${changes}. Totals match the file: ${totals.join(', ')}.`);
}

async function main() {
  const { values } = parseArgs({
    options: { all: { type: 'boolean' }, dir: { type: 'string' }, file: { type: 'string' }, office: { type: 'string' }, year: { type: 'string' } },
  });
  const dir = (values.dir ?? repoDir).replace(/\/$/, '');
  const results: ImportResult[] = [];
  const started = Date.now();
  const run = async (path: string, office: PastOffice, year: number, dataset: PastDataset) => {
    const result = await load(path, office, year, dataset);
    results.push(result);
    print(result);
  };

  if (values.all) {
    if (values.file || values.office || values.year) throw new PastFileError(`--all loads every file, so it takes no --file, --office or --year.\n${USAGE}`);
    const meta = await readMeta(dir);
    for (const office of PAST_OFFICES) for (const year of meta[office].years) await run(`${dir}/${office}-${year}.json`, office, year, datasetFor(meta, office, year));
  } else {
    const office = PAST_OFFICES.find((name) => name === values.office?.toLowerCase());
    if (!values.file || !office || !/^\d{4}$/.test(values.year ?? '')) throw new PastFileError(USAGE);
    // The dataset's name and version come from meta.json beside the file, or the repo's when there is none.
    const beside = isUrl(values.file) ? values.file.replace(/\/[^/]*$/, '') : dirname(resolve(values.file));
    const meta = await readMeta(beside).catch(() => readMeta(dir));
    await run(values.file, office, Number(values.year), datasetFor(meta, office, Number(values.year)));
  }

  console.log('\nPer office:');
  for (const office of PAST_OFFICES) {
    const mine = results.filter((result) => result.office === office);
    if (!mine.length) continue;
    const sum = (key: 'read' | 'inserted' | 'updated' | 'removed' | 'unchanged') => n(mine.reduce((total, result) => total + result[key], 0));
    console.log(`  ${office}: ${mine.length} ${mine.length === 1 ? 'election' : 'elections'}, ${sum('read')} rows read, ${sum('inserted')} inserted, ${sum('updated')} updated, ${sum('removed')} removed, ${sum('unchanged')} unchanged`);
  }
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)} seconds.`);
}

main().then(() => prisma.$disconnect(), async (error) => {
  // A wrong option or a missing file is a typo, not a crash: say which, without a stack trace.
  const typo = error instanceof PastFileError || error instanceof ProviderRefusedError || String(error?.code).startsWith('ERR_PARSE_ARGS') || error?.code === 'ENOENT';
  console.error(typo ? error.message : error);
  await prisma.$disconnect();
  process.exit(1);
});

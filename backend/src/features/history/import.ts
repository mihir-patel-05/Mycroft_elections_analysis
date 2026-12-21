/**
 * Loads one parsed file of past results into `historical_results`.
 *
 * The file is compared with what is stored, and only the difference is written, in one transaction. Loading the same
 * file again writes nothing. Before the transaction commits, the stored rows are added up and must equal the file.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { rowKey, rowsOf, type PastFile, type PastOffice, type PastRow } from './past-file.js';

export const PAST_PARSER_VERSION = 'past-results-1';
const WRITE_BATCH = 2_000;
/** A remote database can take minutes for the first load. */
const TRANSACTION = { maxWait: 30_000, timeout: 600_000 };

export const PAST_SOURCE_KEYS = {
  president: 'mit-election-lab-president',
  /** Presidential elections before 2000, from MIT's state file: a dataset of its own, with its own DOI and version. */
  presidentState: 'mit-election-lab-president-state',
  senate: 'mit-election-lab-senate',
  house: 'mit-election-lab-house',
} as const;
const sourceKey = (file: PastFile) => PAST_SOURCE_KEYS[file.office === 'president' && !file.counties ? 'presidentState' : file.office];

/** What meta.json says about an office's dataset. */
export interface PastDataset {
  dataset: string;
  doi: string;
  /** MIT's version, as YYYYMMDD. */
  version: string;
  attribution: string;
}

export interface PastFileOrigin {
  /** The file's bytes as read, for the hash. */
  text: string;
  /** Where the file is kept: `git:CODE/public/data/past-results/house-2024.json`. Never a path on someone's machine. */
  storageKey: string;
  contentType: string;
}

export interface ImportResult {
  office: PastOffice;
  year: number;
  read: number;
  inserted: number;
  updated: number;
  removed: number;
  unchanged: number;
  /** Every vote in the file, at each level it has. */
  totals: Partial<Record<PastRow['geography'], { rows: number; votes: number; noCount: number }>>;
}

const COMPARED = ['stateCode', 'party', 'partyDetail', 'votes', 'isWriteIn', 'isUnopposed', 'isUnofficial', 'isFirstRound', 'heldInYear'] as const satisfies ReadonlyArray<keyof PastRow>;

export function versionDate(version: string): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(version);
  return match ? new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`) : null;
}

export function totalsOf(rows: PastRow[]): ImportResult['totals'] {
  const totals: ImportResult['totals'] = {};
  for (const row of rows) {
    const total = (totals[row.geography] ??= { rows: 0, votes: 0, noCount: 0 });
    total.rows++;
    if (row.votes === null) total.noCount++;
    else total.votes += row.votes;
  }
  return totals;
}

/** What is stored for one office and year, in the same shape as `totalsOf`. */
export async function storedTotals(db: Prisma.TransactionClient, office: PastRow['office'], year: number): Promise<ImportResult['totals']> {
  // Added up as bigint: a Prisma _sum of an integer column is fine today, but a national total is close to its limit.
  const groups = await db.$queryRaw<Array<{ geography: PastRow['geography']; rows: bigint; votes: bigint | null; counted: bigint }>>`
    SELECT geography::text AS geography, count(*) AS rows, sum(votes)::bigint AS votes, count(votes) AS counted
    FROM historical_results WHERE office = ${office}::"HistoricalOffice" AND year = ${year} GROUP BY geography`;
  return Object.fromEntries(groups.map((group) => [group.geography, { rows: Number(group.rows), votes: Number(group.votes ?? 0), noCount: Number(group.rows - group.counted) }]));
}

const sameTotals = (a: ImportResult['totals'], b: ImportResult['totals']) =>
  (['STATE', 'DISTRICT', 'COUNTY'] as const).every((level) =>
    a[level]?.rows === b[level]?.rows && a[level]?.votes === b[level]?.votes && a[level]?.noCount === b[level]?.noCount);

export async function importPastResults(db: PrismaClient, file: PastFile, dataset: PastDataset, origin: PastFileOrigin, now = new Date()): Promise<ImportResult> {
  const rows = rowsOf(file);
  const { year } = file;
  const office = rows[0].office;
  const totals = totalsOf(rows);

  return db.$transaction(async (tx) => {
    // Two loads at once would both see the table as it was, so the second waits for the first.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('historical_results'))`;
    const stored = new Map((await tx.historicalResult.findMany({
      where: { office, year },
      select: {
        id: true, createdAt: true, office: true, year: true, geography: true, placeId: true, stage: true, special: true, candidateName: true,
        stateCode: true, party: true, partyDetail: true, votes: true, isWriteIn: true, isUnopposed: true, isUnofficial: true, isFirstRound: true, heldInYear: true,
      },
    })).map((row) => [rowKey(row), row]));

    const fresh: PastRow[] = [];
    const changed: Array<{ row: PastRow; id: string; createdAt: Date }> = [];
    for (const row of rows) {
      const key = rowKey(row);
      const old = stored.get(key);
      if (!old) fresh.push(row);
      else if (COMPARED.some((field) => old[field] !== row[field])) changed.push({ row, id: old.id, createdAt: old.createdAt });
      stored.delete(key);
    }
    const gone = [...stored.values()].map((row) => row.id);
    const result: ImportResult = {
      office: file.office, year, read: rows.length, inserted: fresh.length, updated: changed.length, removed: gone.length,
      unchanged: rows.length - fresh.length - changed.length, totals,
    };
    if (fresh.length + changed.length + gone.length === 0) return result;

    const links = await recordSource(tx, file, dataset, origin, result, now);
    // A changed row is written again under its own id: one delete and one insert, however many rows changed.
    const replaced = [...gone, ...changed.map((item) => item.id)];
    for (let i = 0; i < replaced.length; i += WRITE_BATCH) await tx.historicalResult.deleteMany({ where: { id: { in: replaced.slice(i, i + WRITE_BATCH) } } });
    const writes = [
      ...fresh.map((row) => ({ ...row, ...links })),
      ...changed.map(({ row, id, createdAt }) => ({ ...row, ...links, id, createdAt })),
    ];
    for (let i = 0; i < writes.length; i += WRITE_BATCH) await tx.historicalResult.createMany({ data: writes.slice(i, i + WRITE_BATCH) });

    const after = await storedTotals(tx, office, year);
    if (!sameTotals(after, totals)) throw new Error(`The database does not add up to the file for ${file.office} ${year}, so nothing was written.`);
    return result;
  }, TRANSACTION);
}

/** The source, the run and the file that the written rows point to. */
async function recordSource(tx: Prisma.TransactionClient, file: PastFile, dataset: PastDataset, origin: PastFileOrigin, result: ImportResult, now: Date) {
  const described = {
    name: `MIT Election Data and Science Lab, ${dataset.dataset}`,
    homepageUrl: dataset.doi,
    attributionText: dataset.attribution,
    isEnabled: true,
    healthStatus: 'CURRENT' as const,
    lastCheckedAt: now,
    lastSuccessfulAt: now,
  };
  const key = sourceKey(file);
  const source = await tx.dataSource.upsert({
    where: { key },
    create: { key, type: 'OTHER', authority: 'MIT Election Data and Science Lab', ...described },
    update: described,
  });
  const run = await tx.ingestionRun.create({
    data: {
      id: randomUUID(),
      sourceId: source.id,
      status: 'SUCCEEDED',
      parserVersion: PAST_PARSER_VERSION,
      startedAt: now,
      completedAt: new Date(),
      recordsFetched: result.read,
      recordsAccepted: result.inserted + result.updated,
      metadata: { office: file.office, year: file.year, version: dataset.version, file: origin.storageKey, inserted: result.inserted, updated: result.updated, removed: result.removed, unchanged: result.unchanged },
    },
  });
  const contentSha256 = createHash('sha256').update(origin.text).digest('hex');
  const artifact = await tx.rawArtifact.upsert({
    where: { sourceId_contentSha256: { sourceId: source.id, contentSha256 } },
    create: {
      sourceId: source.id,
      ingestionRunId: run.id,
      status: 'VALIDATED',
      storageKey: origin.storageKey,
      contentSha256,
      contentType: origin.contentType,
      payloadByteSize: Buffer.byteLength(origin.text),
      sourceUrl: dataset.doi,
      sourceUpdatedAt: versionDate(dataset.version),
      fetchedAt: now,
    },
    update: {},
  });
  return { sourceId: source.id, ingestionRunId: run.id, rawArtifactId: artifact.id };
}

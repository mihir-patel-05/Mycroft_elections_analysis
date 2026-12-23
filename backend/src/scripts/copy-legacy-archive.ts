/**
 * One-off: copy the rows Mycroft's main database is missing from the `legacy-archive` database
 * (Phase_dev.md section 6.4, step 1.3.1).
 *
 *   npm run legacy:copy              dry run: counts and sample keys per table, writes nothing
 *   npm run legacy:copy -- --apply   copies the missing rows
 *
 * Reads from LEGACY_ARCHIVE_DATABASE_URL and writes only to DATABASE_URL. It refuses to run if either is missing, if
 * they are the same string, or if they turn out to be the same database.
 *
 * BEFORE --apply:
 *   1. A fresh nightly backup of Mycroft's main `Postgres` must exist (check Railway's Backups tab, or take one).
 *   2. Run the dry run first and read it.
 * The owner runs this, not an agent and not CI. It holds every row's key in memory (about 1 GB at today's sizes).
 *   - From a laptop (preferred: it keeps that load off the live `api`). `railway run` runs locally, where
 *     `*.railway.internal` does not resolve, so use the two databases' public URLs (each service's
 *     DATABASE_PUBLIC_URL). Type them at a prompt that does not show or save them, never on the command line, which
 *     the shell keeps in its history. From backend/:
 *       printf 'Postgres public URL: '; read -rs DATABASE_URL; export DATABASE_URL
 *       printf '\nlegacy-archive public URL: '; read -rs LEGACY_ARCHIVE_DATABASE_URL; export LEGACY_ARCHIVE_DATABASE_URL
 *       npm run legacy:copy
 *       unset DATABASE_URL LEGACY_ARCHIVE_DATABASE_URL
 *     Each public URL must end in `?sslmode=require` (`&sslmode=require` after other options), or the script stops.
 *     That encrypts the connection but does not prove which server answered. To prove it as well, save the server's CA
 *     certificate to a file and add `&sslaccept=strict&sslcert=<full path to that file>`.
 *   - Or inside the `api` service, where the private URLs resolve and nothing crosses the public internet:
 *     `railway ssh --service api`, then
 *       printf 'legacy-archive DATABASE_URL: '; read -rs LEGACY_ARCHIVE_DATABASE_URL; export LEGACY_ARCHIVE_DATABASE_URL
 *       node dist/scripts/copy-legacy-archive.js
 *     DATABASE_URL is already set there. (`read -s` needs bash: run `bash` first if the shell is a plain `sh`.)
 *   Add `--apply` (after `--` with npm) for the real run.
 * AFTER the copy from a laptop: turn public access off again on both databases and change their passwords.
 *
 * What it does:
 *   - Copies only rows that Mycroft lacks, insert-only (INSERT ... ON CONFLICT DO NOTHING). It never updates or deletes
 *     a row, so existing rows, including the final vote totals, cannot change.
 *   - A legacy row counts as missing when Mycroft has neither its id nor its natural unique key. A row present under
 *     a different id (both databases kept ingesting after the Nov 14 restore) is not copied; its children are pointed
 *     at Mycroft's id instead.
 *   - Tables, in dependency order: ingestion_runs (only the runs that copied rows need), raw_artifacts,
 *     result_snapshots, candidate_votes, contest_metrics, market_snapshots. Reference rows (data_sources, contests,
 *     candidacies, reporting_units) are never copied: a row whose reference is missing from Mycroft is skipped and
 *     reported.
 *   - Tables where Mycroft is ahead (ingestion_runs as a whole, independent_expenditures, receipts, disbursements) are
 *     counted, not copied.
 *   - With --apply, each table is copied in its own transaction, with before and after counts. If a table inserts a
 *     different number of rows than planned (say the ingestor wrote the same row meanwhile), that table rolls back and
 *     the script stops with a non-zero exit; running it again plans from the new state. A second --apply copies
 *     nothing.
 */
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;
type Log = (line: string) => void;

/** A column that points at another table. */
interface Reference {
  column: string;
  parent: string;
  nullable: boolean;
  /**
   * check: a reference table that is never copied; the parent must already be in Mycroft.
   * map:   a table this script copies; the value is rewritten to Mycroft's id for the same row.
   * run:   ingestion_runs; the parent is copied from legacy when Mycroft lacks it.
   */
  kind: 'check' | 'map' | 'run';
}

interface TableSpec {
  table: string;
  /** The natural unique key, besides the id. */
  key: string[];
  /** A timestamp shown as the range of the missing rows. */
  time: string;
  references: Reference[];
}

/** In planning order: a table's parents come before it. */
export const COPIED_TABLES: TableSpec[] = [
  {
    table: 'raw_artifacts',
    key: ['source_id', 'content_sha256'],
    time: 'fetched_at',
    references: [
      { column: 'source_id', parent: 'data_sources', nullable: false, kind: 'check' },
      { column: 'ingestion_run_id', parent: 'ingestion_runs', nullable: false, kind: 'run' },
    ],
  },
  {
    table: 'result_snapshots',
    key: ['contest_id', 'source_id', 'payload_sha256'],
    time: 'received_at',
    references: [
      { column: 'contest_id', parent: 'contests', nullable: false, kind: 'check' },
      { column: 'source_id', parent: 'data_sources', nullable: false, kind: 'check' },
      { column: 'ingestion_run_id', parent: 'ingestion_runs', nullable: true, kind: 'run' },
      { column: 'raw_artifact_id', parent: 'raw_artifacts', nullable: true, kind: 'map' },
    ],
  },
  {
    table: 'candidate_votes',
    key: ['snapshot_id', 'candidacy_id', 'reporting_unit_id', 'vote_type'],
    time: 'created_at',
    references: [
      { column: 'snapshot_id', parent: 'result_snapshots', nullable: false, kind: 'map' },
      { column: 'candidacy_id', parent: 'candidacies', nullable: false, kind: 'check' },
      { column: 'reporting_unit_id', parent: 'reporting_units', nullable: false, kind: 'check' },
    ],
  },
  {
    table: 'contest_metrics',
    key: ['snapshot_id', 'reporting_unit_id'],
    time: 'created_at',
    references: [
      { column: 'snapshot_id', parent: 'result_snapshots', nullable: false, kind: 'map' },
      { column: 'reporting_unit_id', parent: 'reporting_units', nullable: false, kind: 'check' },
    ],
  },
  {
    table: 'market_snapshots',
    key: ['provider', 'source_market_id', 'captured_hour'],
    time: 'captured_hour',
    references: [
      { column: 'source_id', parent: 'data_sources', nullable: false, kind: 'check' },
      { column: 'contest_id', parent: 'contests', nullable: true, kind: 'check' },
    ],
  },
];

/** Insert order: ingestion runs first, since raw artifacts and snapshots point at them. */
export const APPLY_ORDER = ['ingestion_runs', ...COPIED_TABLES.map((spec) => spec.table)];

/** Mycroft kept syncing these after the restore, so it has more rows than legacy. Counted, never copied. */
export const AHEAD_TABLES = ['ingestion_runs', 'independent_expenditures', 'receipts', 'disbursements'];

const PAGE = 50_000;
const CHUNK = 500;
const SAMPLE = 5;
const SEP = '\u001f';
const TIMESTAMP_TEXT = `'YYYY-MM-DD"T"HH24:MI:SS.US'`;

export interface TablePlan {
  table: string;
  legacyRows: number;
  presentById: number;
  presentByKey: number;
  /** Ids of legacy rows to insert, with any column rewritten to Mycroft's id for the same parent. */
  rows: { id: string; rewrites?: Record<string, string> }[];
  skipped: Record<string, number>;
  sampleKeys: string[];
  timeRange: [string, string] | null;
}

export interface CopyPlan {
  tables: TablePlan[];
  ahead: { table: string; legacy: number | null; mycroft: number | null }[];
}

export interface AppliedTable {
  table: string;
  before: number;
  inserted: number;
  after: number;
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

async function tableExists(db: Db, table: string): Promise<boolean> {
  const rows = await db.$queryRawUnsafe<{ exists: boolean }[]>(`SELECT to_regclass($1) IS NOT NULL AS exists`, `public.${table}`);
  return rows[0]?.exists ?? false;
}

async function countRows(db: Db, table: string): Promise<number> {
  const rows = await db.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${quote(table)}`);
  return rows[0].n;
}

interface ColumnInfo {
  name: string;
  dataType: string;
}

async function columns(db: Db, table: string): Promise<ColumnInfo[]> {
  const rows = await db.$queryRawUnsafe<{ name: string; data_type: string }[]>(
    `SELECT column_name AS name, data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
    table,
  );
  return rows.map((row) => ({ name: row.name, dataType: row.data_type }));
}

/** A column as stable text, the same in both databases whatever their DateStyle. */
function asText(column: ColumnInfo | undefined, name: string): string {
  if (column?.dataType.startsWith('timestamp')) return `to_char(${quote(name)}, ${TIMESTAMP_TEXT})`;
  return `${quote(name)}::text`;
}

/** Reads `SELECT id, <columns> FROM table` in pages ordered by id, every value as text. */
async function readAll(db: Db, table: string, wanted: string[]): Promise<Record<string, string | null>[]> {
  const info = new Map((await columns(db, table)).map((column) => [column.name, column]));
  for (const name of ['id', ...wanted]) if (!info.has(name)) throw new Error(`${table}.${name} does not exist`);
  const select = wanted.map((name, index) => `${asText(info.get(name), name)} AS c${index}`).join(', ');
  const out: Record<string, string | null>[] = [];
  let after = '';
  for (;;) {
    const page = await db.$queryRawUnsafe<Record<string, string | null>[]>(
      `SELECT id${select ? `, ${select}` : ''} FROM ${quote(table)} WHERE id > $1 ORDER BY id LIMIT ${PAGE}`,
      after,
    );
    for (const row of page) {
      const record: Record<string, string | null> = { id: row.id };
      wanted.forEach((name, index) => (record[name] = row[`c${index}`]));
      out.push(record);
    }
    if (page.length < PAGE) return out;
    after = page[page.length - 1].id as string;
  }
}

/** Which of these ids exist in the table. */
async function existingIds(db: Db, table: string, ids: Iterable<string>): Promise<Set<string>> {
  const found = new Set<string>();
  for (const part of chunks([...new Set(ids)], 5_000)) {
    const rows = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM ${quote(table)} WHERE id = ANY($1::text[])`, part);
    for (const row of rows) found.add(row.id);
  }
  return found;
}

function bump(counts: Record<string, number>, reason: string) {
  counts[reason] = (counts[reason] ?? 0) + 1;
}

/**
 * Works out, without writing anything, which legacy rows Mycroft is missing and which of them can be copied.
 * Tables are planned in dependency order, so a child counts a parent that will be copied as present.
 */
export async function planCopy(source: Db, target: Db): Promise<CopyPlan> {
  /** Per copied table: legacy id -> Mycroft id for the same row (itself when copied or present under the same id). */
  const idMap = new Map<string, Map<string, string>>();
  /** Legacy ingestion runs (id -> source_id and created_at), read once when first needed. */
  let legacyRuns: Map<string, { sourceId: string; createdAt: string }> | null = null;
  /** Ingestion runs Mycroft lacks: legacy id -> whether it can be copied (it exists in legacy, its source in Mycroft). */
  const runCopyable = new Map<string, boolean>();
  /** Ingestion runs that planned rows point at and Mycroft lacks. */
  const runsToCopy = new Set<string>();
  const tables: TablePlan[] = [];

  for (const spec of COPIED_TABLES) {
    const refColumns = spec.references.map((ref) => ref.column).filter((column) => !spec.key.includes(column));
    const legacy = await readAll(source, spec.table, [...spec.key, ...refColumns, spec.time]);
    const mycroft = await readAll(target, spec.table, spec.key);
    const mycroftIds = new Set(mycroft.map((row) => row.id as string));
    const mycroftKeys = new Map(mycroft.map((row) => [spec.key.map((column) => row[column] ?? '').join(SEP), row.id as string]));
    mycroft.length = 0;

    const map = new Map<string, string>();
    idMap.set(spec.table, map);
    const plan: TablePlan = {
      table: spec.table,
      legacyRows: legacy.length,
      presentById: 0,
      presentByKey: 0,
      rows: [],
      skipped: {},
      sampleKeys: [],
      timeRange: null,
    };

    // Step 1: present by id, present by natural key (after mapping parents to Mycroft's ids), or a candidate.
    const candidates: { row: Record<string, string | null>; rewrites: Record<string, string>; key: string }[] = [];
    for (const row of legacy) {
      const id = row.id as string;
      if (mycroftIds.has(id)) {
        plan.presentById += 1;
        map.set(id, id);
        continue;
      }
      const rewrites: Record<string, string> = {};
      let unmapped: Reference | null = null;
      for (const ref of spec.references) {
        const value = row[ref.column];
        if (ref.kind !== 'map' || value === null || value === undefined) continue;
        const mapped = idMap.get(ref.parent)?.get(value);
        if (mapped === undefined) {
          unmapped = ref;
          break;
        }
        if (mapped !== value) rewrites[ref.column] = mapped;
      }
      if (unmapped) {
        bump(plan.skipped, `${unmapped.column}: ${unmapped.parent} row neither in Mycroft nor copied`);
        continue;
      }
      const key = spec.key.map((column) => rewrites[column] ?? row[column] ?? '').join(SEP);
      const existing = mycroftKeys.get(key);
      if (existing !== undefined) {
        plan.presentByKey += 1;
        map.set(id, existing);
        continue;
      }
      candidates.push({ row, rewrites, key });
    }

    // Step 2: each candidate's other references must be in Mycroft, or (ingestion runs only) be copyable from legacy.
    const missing = new Map<string, Set<string>>();
    for (const ref of spec.references) {
      if (ref.kind === 'map') continue;
      const values = candidates.map((item) => item.row[ref.column]).filter((value): value is string => !!value);
      const present = await existingIds(target, ref.parent, values);
      const absent = new Set(values.filter((value) => !present.has(value)));
      if (ref.kind === 'run' && absent.size > 0) {
        legacyRuns ??= new Map(
          (await readAll(source, 'ingestion_runs', ['source_id', 'created_at'])).map((run) => [
            run.id as string,
            { sourceId: run.source_id as string, createdAt: run.created_at as string },
          ]),
        );
        const unknown = [...absent].filter((id) => !runCopyable.has(id));
        const sources = await existingIds(target, 'data_sources', unknown.flatMap((id) => legacyRuns!.get(id)?.sourceId ?? []));
        for (const id of unknown) runCopyable.set(id, sources.has(legacyRuns.get(id)?.sourceId ?? ''));
      }
      missing.set(ref.column, absent);
    }

    for (const candidate of candidates) {
      let failed: Reference | undefined;
      for (const ref of spec.references) {
        if (ref.kind === 'map') continue;
        const value = candidate.row[ref.column];
        if (value === null || value === undefined) {
          if (!ref.nullable) failed = ref;
        } else if (missing.get(ref.column)?.has(value) && !(ref.kind === 'run' && runCopyable.get(value))) {
          failed = ref;
        }
        if (failed) break;
      }
      if (failed) {
        bump(plan.skipped, `${failed.column}: ${failed.parent} row missing from Mycroft${failed.kind === 'run' ? ' and legacy' : ''}`);
        continue;
      }
      const id = candidate.row.id as string;
      map.set(id, id);
      plan.rows.push(Object.keys(candidate.rewrites).length > 0 ? { id, rewrites: candidate.rewrites } : { id });
      for (const ref of spec.references) {
        const value = candidate.row[ref.column];
        if (ref.kind === 'run' && value && missing.get(ref.column)?.has(value)) runsToCopy.add(value);
      }
      if (plan.sampleKeys.length < SAMPLE) plan.sampleKeys.push(candidate.key.split(SEP).join(' | '));
      const time = candidate.row[spec.time];
      if (time) {
        if (!plan.timeRange) plan.timeRange = [time, time];
        else {
          if (time < plan.timeRange[0]) plan.timeRange[0] = time;
          if (time > plan.timeRange[1]) plan.timeRange[1] = time;
        }
      }
    }
    tables.push(plan);
  }

  // Ingestion runs go first when applying: the planned raw artifacts and snapshots point at them.
  const runIds = [...runsToCopy].sort();
  const runTimes = runIds.map((id) => legacyRuns?.get(id)?.createdAt ?? '').filter(Boolean).sort();
  tables.unshift({
    table: 'ingestion_runs',
    legacyRows: await countRows(source, 'ingestion_runs'),
    presentById: 0,
    presentByKey: 0,
    rows: runIds.map((id) => ({ id })),
    skipped: {},
    sampleKeys: runIds.slice(0, SAMPLE),
    timeRange: runTimes.length > 0 ? [runTimes[0], runTimes[runTimes.length - 1]] : null,
  });

  const ahead: CopyPlan['ahead'] = [];
  for (const table of AHEAD_TABLES) {
    ahead.push({
      table,
      legacy: (await tableExists(source, table)) ? await countRows(source, table) : null,
      mycroft: (await tableExists(target, table)) ? await countRows(target, table) : null,
    });
  }
  return { tables, ahead };
}

/** One SELECT expression that turns a row into JSON losslessly: numbers as text, JSON as JSON, the rest as to_jsonb. */
function rowAsJson(cols: ColumnInfo[]): string {
  const pairs = cols.map((column) => {
    const name = quote(column.name);
    const lossy = ['numeric', 'bigint', 'real', 'double precision', 'money'].includes(column.dataType);
    return `'${column.name.replace(/'/g, "''")}', ${lossy ? `${name}::text` : name}`;
  });
  // jsonb_build_object takes at most 100 arguments.
  return chunks(pairs, 40)
    .map((part) => `jsonb_build_object(${part.join(', ')})`)
    .join(' || ');
}

/** Serial or identity columns of a table, so their sequences can be moved past copied ids. */
async function serialColumns(db: Db, table: string): Promise<string[]> {
  const rows = await db.$queryRawUnsafe<{ name: string }[]>(
    `SELECT column_name AS name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 AND (column_default LIKE 'nextval(%' OR is_identity = 'YES')`,
    table,
  );
  return rows.map((row) => row.name);
}

/** Copies one table's planned rows in a single transaction. Throws (and rolls back) if the count is off. */
async function applyTable(source: PrismaClient, target: PrismaClient, plan: TablePlan, log: Log): Promise<AppliedTable> {
  const sourceColumns = await columns(source, plan.table);
  const targetNames = new Set((await columns(target, plan.table)).map((column) => column.name));
  const dropped = sourceColumns.filter((column) => !targetNames.has(column.name)).map((column) => column.name);
  if (dropped.length > 0) throw new Error(`${plan.table}: legacy columns missing from Mycroft (${dropped.join(', ')}); refusing to drop data`);
  const columnList = sourceColumns.map((column) => quote(column.name)).join(', ');
  const select = rowAsJson(sourceColumns);
  const rewrites = new Map(plan.rows.map((row) => [row.id, row.rewrites]));

  return target.$transaction(
    async (tx) => {
      const before = await countRows(tx, plan.table);
      let inserted = 0;
      for (const part of chunks(plan.rows.map((row) => row.id), CHUNK)) {
        const fetched = await source.$queryRawUnsafe<{ row: Record<string, unknown> }[]>(
          `SELECT ${select} AS row FROM ${quote(plan.table)} WHERE id = ANY($1::text[])`,
          part,
        );
        if (fetched.length !== part.length) throw new Error(`${plan.table}: ${part.length - fetched.length} planned rows vanished from legacy`);
        const rows = fetched.map(({ row }) => ({ ...row, ...(rewrites.get(row.id as string) ?? {}) }));
        const result = await tx.$queryRawUnsafe<{ id: string }[]>(
          `INSERT INTO ${quote(plan.table)} (${columnList})
           SELECT ${columnList} FROM jsonb_populate_recordset(NULL::${quote(plan.table)}, $1::jsonb)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          JSON.stringify(rows),
        );
        inserted += result.length;
      }
      if (inserted !== plan.rows.length) {
        throw new Error(`${plan.table}: planned ${plan.rows.length} rows but inserted ${inserted}; rolled back. Run the dry run again.`);
      }
      for (const column of await serialColumns(tx, plan.table)) {
        await tx.$executeRawUnsafe(
          `SELECT setval(pg_get_serial_sequence($1, $2), GREATEST((SELECT max(${quote(column)}) FROM ${quote(plan.table)}), 1))`,
          plan.table,
          column,
        );
      }
      const after = await countRows(tx, plan.table);
      if (after !== before + inserted) throw new Error(`${plan.table}: count went ${before} -> ${after}, expected +${inserted}; rolled back`);
      log(`${plan.table}: ${before} -> ${after} (+${inserted})`);
      return { table: plan.table, before, inserted, after };
    },
    { maxWait: 60_000, timeout: 60 * 60_000 },
  );
}

export function printPlan(plan: CopyPlan, log: Log) {
  const number = new Intl.NumberFormat('en-US');
  for (const table of plan.tables) {
    log(`\n${table.table}`);
    if (table.table === 'ingestion_runs') {
      log(`  legacy rows: ${number.format(table.legacyRows)} (only runs that copied rows point at are copied)`);
    } else {
      log(`  legacy rows: ${number.format(table.legacyRows)}; already in Mycroft: ${number.format(table.presentById)} by id, ${number.format(table.presentByKey)} by natural key`);
    }
    log(`  missing from Mycroft, to copy: ${number.format(table.rows.length)}`);
    for (const [reason, count] of Object.entries(table.skipped)) log(`  skipped, ${reason}: ${number.format(count)}`);
    if (table.timeRange) log(`  time range: ${table.timeRange[0]} to ${table.timeRange[1]}`);
    for (const key of table.sampleKeys) log(`  e.g. ${key}`);
  }
  log('\nNot copied (Mycroft is ahead):');
  for (const row of plan.ahead) {
    const show = (value: number | null) => (value === null ? 'no table' : number.format(value));
    log(`  ${row.table}: legacy ${show(row.legacy)}, Mycroft ${show(row.mycroft)}`);
  }
}

/** A database on this machine, on a private network (Railway's, or a container's plain name), or a local socket. */
function isPrivateHost(host: string): boolean {
  return !host.includes('.') && !host.includes(':') || ['127.0.0.1', '[::1]'].includes(host) || host.endsWith('.railway.internal');
}

/** Prisma falls back to a plain connection unless told not to, so a public address must ask for encryption. */
function checkEncrypted(name: string, value: string): void {
  if (!URL.canParse(value)) throw new Error(`${name} is not a database URL`);
  const url = new URL(value);
  if (isPrivateHost(url.hostname)) return;
  if (url.searchParams.get('sslmode') !== 'require') throw new Error(`${name} is a public address, so add sslmode=require to it`);
  if (url.searchParams.get('sslaccept') !== 'strict') {
    console.warn(`${name}: the connection is encrypted, but the server's certificate is not checked. See the notes at the top of this script.`);
  }
}

/**
 * Refuses two URLs that are the same database (also checked by server address and name once connected), and a public
 * address without encryption. Never puts a URL in a message: it holds a password.
 */
export function checkUrls(env: NodeJS.ProcessEnv): { sourceUrl: string; targetUrl: string } {
  const sourceUrl = env.LEGACY_ARCHIVE_DATABASE_URL?.trim();
  const targetUrl = env.DATABASE_URL?.trim();
  if (!sourceUrl) throw new Error('LEGACY_ARCHIVE_DATABASE_URL is not set');
  if (!targetUrl) throw new Error('DATABASE_URL is not set');
  if (sourceUrl === targetUrl) throw new Error('LEGACY_ARCHIVE_DATABASE_URL and DATABASE_URL are the same');
  checkEncrypted('LEGACY_ARCHIVE_DATABASE_URL', sourceUrl);
  checkEncrypted('DATABASE_URL', targetUrl);
  return { sourceUrl, targetUrl };
}

async function identity(db: Db): Promise<string> {
  const rows = await db.$queryRawUnsafe<{ who: string }[]>(
    `SELECT concat_ws('/', coalesce(host(inet_server_addr()), 'socket'), inet_server_port()::text, current_database()) AS who`,
  );
  return rows[0].who;
}

export async function runCopy(source: PrismaClient, target: PrismaClient, options: { apply: boolean; log?: Log }) {
  const log = options.log ?? ((line: string) => console.log(line));
  const [sourceId, targetId] = [await identity(source), await identity(target)];
  if (sourceId === targetId) throw new Error(`Both URLs reach the same database (${targetId})`);
  for (const table of APPLY_ORDER) {
    if (!(await tableExists(source, table))) throw new Error(`legacy-archive has no ${table} table`);
    if (!(await tableExists(target, table))) throw new Error(`Mycroft has no ${table} table`);
  }

  log(options.apply ? 'Mode: --apply (copies the missing rows)' : 'Mode: dry run (writes nothing; add --apply to copy)');
  const plan = await planCopy(source, target);
  printPlan(plan, log);
  if (!options.apply) return { plan, applied: [] as AppliedTable[] };

  log('\nCopying, one transaction per table:');
  const applied: AppliedTable[] = [];
  for (const table of APPLY_ORDER) {
    const tablePlan = plan.tables.find((item) => item.table === table)!;
    if (tablePlan.rows.length === 0) {
      const count = await countRows(target, table);
      log(`${table}: nothing to copy (${count})`);
      applied.push({ table, before: count, inserted: 0, after: count });
      continue;
    }
    applied.push(await applyTable(source, target, tablePlan, log));
  }
  return { plan, applied };
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => arg !== '--apply');
  if (unknown.length > 0) {
    console.error(`Unknown argument(s): ${unknown.join(' ')}\nUsage: npm run legacy:copy [-- --apply]`);
    process.exit(2);
  }
  const { sourceUrl, targetUrl } = checkUrls(process.env);
  const source = new PrismaClient({ datasources: { db: { url: sourceUrl } } });
  const target = new PrismaClient({ datasources: { db: { url: targetUrl } } });
  try {
    await runCopy(source, target, { apply: args.includes('--apply') });
  } finally {
    await Promise.all([source.$disconnect(), target.$disconnect()]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`\nFailed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}

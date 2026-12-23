/**
 * Syncs OpenFEC Schedule E (independent expenditures) for one cycle.
 *
 * Each run does two things within one page budget:
 *
 * 1. Recent window. Re-fetches every line dated in the last SCHEDULE_E_WINDOW_DAYS
 *    days. New 24/48-hour notices and new regular reports mostly land here.
 *    When the window is fetched completely, lines in it that OpenFEC no longer
 *    returns (replaced by an amendment) are deleted.
 * 2. Backfill. Walks everything older than the window, newest first, resuming
 *    from a stored keyset cursor so a large cycle loads over several runs. A
 *    finished backfill is restarted weekly to pick up late amendments.
 *
 * A pass that read far fewer lines than OpenFEC counts, or than are stored, deletes
 * nothing: an empty or cut-off answer also looks like the end of the list.
 *
 * Requests use `most_recent=true`, so only the latest version of an amended
 * report comes back.
 */
import type { PrismaClient, Prisma } from '@prisma/client';
import type { FECKeysetBatch, FECKeysetCursor } from '../../config/fec-client.js';
import { hasImplausibleAmount, scheduleERow, scheduleESubId, type FECScheduleE } from './schedule-e.js';

export const SCHEDULE_E_ENDPOINT = '/schedules/schedule_e/';
const PAGES_PER_BATCH = 10;
const UPSERT_CHUNK = 100;
const BACKFILL_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A finished pass must have read this share of OpenFEC's own count. Lines we cannot use are the rest. */
const MIN_SHARE_OF_COUNT = 0.9;
/**
 * The most stored lines one pass may delete when OpenFEC gives no count: this share of those it saw, or a handful.
 * With a count the pass is known to be whole, so it may delete as many as it saw, or a handful: an amended report
 * replaces all its lines, which can be most of a quiet month, and may come back shorter.
 */
const MAX_DELETE_SHARE = 0.25;
const MAX_DELETE_FEW = 10;

export interface ScheduleEClient {
  getKeysetBatch<T>(endpoint: string, params: Record<string, unknown>, maxPages: number, initialCursor?: FECKeysetCursor): Promise<FECKeysetBatch<T>>;
}

export interface ScheduleESyncOptions {
  cycle: number;
  windowDays: number;
  maxPages: number;
  /** Lines per OpenFEC page, for counting pages used by a batch that ends early. */
  pageSize?: number;
  now?: Date;
  log?: (message: string) => void;
}

export interface ScheduleESyncStats {
  cycle: number;
  pages: number;
  /** Why stored lines that a finished pass did not see were kept, or null. The next run tries again. */
  deleteRefused: string | null;
  window: { rows: number; skipped: number; complete: boolean; deleted: number; from: string };
  backfill: { rows: number; skipped: number; complete: boolean; deleted: number; before: string | null };
}

/** "2026-09-10": OpenFEC's date filters take ISO dates. */
export const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const startOfDay = (date: Date) => new Date(`${isoDay(date)}T00:00:00Z`);

type Db = Pick<PrismaClient, 'independentExpenditure' | 'scheduleESyncState' | '$transaction'>;

async function storeLines(db: Db, lines: FECScheduleE[], cycle: number, fetchedAt: Date) {
  const rows = lines.map((line) => scheduleERow(line, cycle, fetchedAt)).filter((row): row is Prisma.IndependentExpenditureCreateInput => row !== null);
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    await db.$transaction(rows.slice(i, i + UPSERT_CHUNK).map((row) => db.independentExpenditure.upsert({
      where: { subId: row.subId },
      create: row,
      update: row,
    })));
  }
  // A line with an impossible amount is still on file: mark it seen, so its stored version is kept and not deleted as withdrawn.
  const broken = lines.filter(hasImplausibleAmount).map(scheduleESubId).filter((subId): subId is string => subId !== null);
  if (broken.length > 0) {
    console.error(`❌ Schedule E: ${broken.length} line(s) with an amount out of range; kept what was stored`);
    await db.independentExpenditure.updateMany({ where: { subId: { in: broken } }, data: { fetchedAt } });
  }
  return { stored: rows.length, skipped: lines.length - rows.length };
}

/**
 * Fetch a keyset-paginated query in batches, storing each batch as it arrives,
 * until it is exhausted or the page budget runs out.
 */
async function walk(
  db: Db,
  client: ScheduleEClient,
  params: Record<string, unknown>,
  budget: { pages: number; pageSize: number },
  cycle: number,
  fetchedAt: Date,
  cursor: FECKeysetCursor = {},
  onBatch?: (nextCursor: FECKeysetCursor | null) => Promise<void>,
) {
  let rows = 0;
  let skipped = 0;
  let total: number | null = null;
  let next: FECKeysetCursor | null = cursor;
  while (next && budget.pages > 0) {
    const pages = Math.min(PAGES_PER_BATCH, budget.pages);
    const batch: FECKeysetBatch<FECScheduleE> = await client.getKeysetBatch<FECScheduleE>(SCHEDULE_E_ENDPOINT, params, pages, next);
    // A batch that ends early used fewer pages; count what a full page of results implies.
    budget.pages -= batch.exhausted ? Math.min(pages, Math.max(1, Math.ceil(batch.results.length / budget.pageSize))) : pages;
    const stored = await storeLines(db, batch.results, cycle, fetchedAt);
    if (batch.total != null) total = Math.max(total ?? 0, batch.total);
    rows += stored.stored;
    skipped += stored.skipped;
    next = batch.exhausted ? null : batch.nextCursor;
    await onBatch?.(next);
  }
  return { rows, skipped, total, complete: next === null };
}

/**
 * Delete the stored lines in `dates` that a finished pass, begun at `since`, did not see: they were replaced or
 * withdrawn. When the pass looks cut off it deletes nothing and says why.
 */
async function deleteUnseen(
  db: Db,
  scope: { cycle: number; dates: Prisma.DateTimeNullableFilter; since: Date; skipped: number; total: number | null },
): Promise<{ deleted: number; refused: string | null }> {
  const lines = { cycle: scope.cycle, expenditureDate: scope.dates };
  const unseen = { ...lines, fetchedAt: { lt: scope.since } };
  const [seen, gone] = [
    await db.independentExpenditure.count({ where: { ...lines, fetchedAt: { gte: scope.since } } }),
    await db.independentExpenditure.count({ where: unseen }),
  ];
  if (gone === 0) return { deleted: 0, refused: null };
  if (scope.total !== null && seen + scope.skipped < scope.total * MIN_SHARE_OF_COUNT) {
    return { deleted: 0, refused: `read ${seen + scope.skipped} of the ${scope.total} lines OpenFEC counts; kept ${gone} stored lines it did not return` };
  }
  // A count of 0 while lines are stored is no count, so it never allows a delete.
  const mostDeleted = scope.total === 0 || seen === 0 ? 0 : Math.max(MAX_DELETE_FEW, scope.total !== null ? seen : seen * MAX_DELETE_SHARE);
  if (gone > mostDeleted) {
    return { deleted: 0, refused: `read ${seen} lines but not ${gone} others that are stored; kept them` };
  }
  return { deleted: (await db.independentExpenditure.deleteMany({ where: unseen })).count, refused: null };
}

export async function syncScheduleE(db: Db, client: ScheduleEClient, options: ScheduleESyncOptions): Promise<ScheduleESyncStats> {
  const { cycle, windowDays, maxPages } = options;
  const now = options.now ?? new Date();
  const log = options.log ?? console.log;
  const runStart = new Date(now);
  const budget = { pages: maxPages, pageSize: options.pageSize ?? 100 };
  const windowStart = startOfDay(new Date(now.getTime() - windowDays * DAY_MS));
  const base = { cycle, most_recent: true, sort: '-expenditure_date' };

  let state = await db.scheduleESyncState.upsert({ where: { cycle }, create: { cycle }, update: {} });

  // 1. Recent window, fetched in full every run.
  log(`  Schedule E ${cycle}: recent window from ${isoDay(windowStart)}`);
  const window = await walk(db, client, { ...base, min_date: isoDay(windowStart) }, budget, cycle, runStart);
  let windowDeleted = 0;
  let windowRefused: string | null = null;
  if (window.complete) {
    const result = await deleteUnseen(db, { cycle, dates: { gte: windowStart }, since: runStart, skipped: window.skipped, total: window.total });
    windowDeleted = result.deleted;
    windowRefused = result.refused;
    // A cut-off answer is not a sync, so the "last synced" time the page shows stays.
    state = await db.scheduleESyncState.update({ where: { cycle }, data: windowRefused ? { lastError: `Recent window: ${windowRefused}` } : { lastWindowSyncedAt: now, lastError: null } });
  } else {
    log(`  Schedule E ${cycle}: recent window not finished within ${maxPages} pages; raise SCHEDULE_E_MAX_PAGES`);
  }

  // 2. Backfill, resuming from the stored cursor. Restart it weekly once finished.
  const stale = state.backfillComplete && (!state.backfillDoneAt || now.getTime() - state.backfillDoneAt.getTime() > BACKFILL_REFRESH_MS);
  if (!state.backfillBefore || stale) {
    state = await db.scheduleESyncState.update({
      where: { cycle },
      data: { backfillBefore: windowStart, backfillCursor: {}, backfillStartedAt: now, backfillComplete: false, backfillDoneAt: null },
    });
  }

  let backfillRefused: string | null = null;
  const backfill = { rows: 0, skipped: 0, complete: state.backfillComplete, deleted: 0 };
  if (!state.backfillComplete && state.backfillBefore && budget.pages > 0) {
    const before = state.backfillBefore;
    const startedAt = state.backfillStartedAt ?? now;
    // OpenFEC's max_date is inclusive, so stop the day before the window began.
    const params = { ...base, max_date: isoDay(new Date(before.getTime() - DAY_MS)) };
    log(`  Schedule E ${cycle}: backfill before ${isoDay(before)}`);
    const result = await walk(
      db, client, params, budget, cycle, runStart,
      (state.backfillCursor as FECKeysetCursor | null) ?? {},
      async (nextCursor) => {
        await db.scheduleESyncState.update({
          where: { cycle },
          data: nextCursor ? { backfillCursor: nextCursor } : { backfillCursor: {}, backfillComplete: true, backfillDoneAt: now },
        });
      },
    );
    backfill.rows = result.rows;
    backfill.skipped = result.skipped;
    backfill.complete = result.complete;
    if (result.complete) {
      const deletion = await deleteUnseen(db, { cycle, dates: { lt: before }, since: startedAt, skipped: result.skipped, total: result.total });
      backfill.deleted = deletion.deleted;
      backfillRefused = deletion.refused;
      if (backfillRefused) {
        // Start the backfill again on the next run rather than in a week.
        backfill.complete = false;
        await db.scheduleESyncState.update({
          where: { cycle },
          data: { backfillBefore: null, backfillComplete: false, backfillDoneAt: null, lastError: `Backfill: ${backfillRefused}` },
        });
      }
    }
  }
  const deleteRefused = [windowRefused && `recent window ${windowRefused}`, backfillRefused && `backfill ${backfillRefused}`].filter(Boolean).join('; ') || null;
  if (deleteRefused) log(`  ❌ Schedule E ${cycle}: ${deleteRefused}`);

  return {
    cycle,
    pages: maxPages - budget.pages,
    deleteRefused,
    window: { rows: window.rows, skipped: window.skipped, complete: window.complete, deleted: windowDeleted, from: isoDay(windowStart) },
    backfill: { ...backfill, before: state.backfillBefore ? isoDay(state.backfillBefore) : null },
  };
}

export async function recordScheduleEError(db: Db, cycle: number, error: unknown) {
  await db.scheduleESyncState.upsert({
    where: { cycle },
    create: { cycle, lastError: error instanceof Error ? error.message : String(error) },
    update: { lastError: error instanceof Error ? error.message : String(error) },
  });
}

/**
 * Stale-data and database-size alerts (specs/014-monitoring FR-7 to FR-10).
 *
 * - Ticks: the newest market_ticks row (F-20) is older than the threshold. An empty table counts from when api started.
 * - Archive: after the due hour (Eastern), there's no signal_archive row (F-50) for today's Eastern date.
 * - Size: the database is past the threshold (70% of the 5 GiB volume by default).
 * - 2028 news: the last good search (F-101) finished longer ago than the threshold. With none, it counts from when api started.
 *
 * The tables are read with raw SQL and a missing one is skipped quietly, so this works before or after the branches that
 * create them. Nothing here writes to the database.
 */
import cron from 'node-cron';
import { NEWS_2028_SOURCE_KEY } from '../../features/election-news/contracts.js';
import type { MonitoringConfig } from './config.js';
import { maskSecrets } from './scrub.js';
import { reportAlert } from './sentry.js';

export interface RawQueryable {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
}

export type CheckKey = 'ticks' | 'archive' | 'db-size' | 'news-2028';

export interface Problem {
  key: CheckKey;
  message: string;
  details: Record<string, string | number | null>;
}

export interface FreshnessReport {
  problems: Problem[];
  /** Checks that found everything in order. */
  passed: CheckKey[];
  /** Tables that don't exist yet, so their check was skipped. */
  missingTables: string[];
  /** Checks that could not run (the database is down, a column is missing). */
  failed: Array<{ key: CheckKey; reason: string }>;
}

type Settings = MonitoringConfig['staleData'];

const HOUR_MS = 3600 * 1000;

/** Today's date (YYYY-MM-DD) and the hour (0 to 23) in Eastern time. */
export function easternDateAndHour(now: Date): { date: string; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

async function tableExists(db: RawQueryable, name: string): Promise<boolean> {
  const rows = await db.$queryRaw<Array<{ present: boolean }>>`SELECT to_regclass(${name}::text) IS NOT NULL AS present`;
  return rows[0]?.present === true;
}

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));

export async function checkFreshness(db: RawQueryable, settings: Settings, now: Date, startedAt: Date): Promise<FreshnessReport> {
  const report: FreshnessReport = { problems: [], passed: [], missingTables: [], failed: [] };
  const attempt = async (key: CheckKey, check: () => Promise<void>) => {
    try {
      await check();
    } catch (error) {
      report.failed.push({ key, reason: error instanceof Error ? error.message.split('\n').slice(-1)[0] : String(error) });
    }
  };

  if (settings.ticksMaxHours !== null) {
    const maxHours = settings.ticksMaxHours;
    await attempt('ticks', async () => {
      if (!(await tableExists(db, 'market_ticks'))) {
        report.missingTables.push('market_ticks');
        return;
      }
      const rows = await db.$queryRaw<Array<{ last: Date | null }>>`SELECT max(ts) AS last FROM market_ticks`;
      const last = rows[0]?.last ? new Date(rows[0].last) : null;
      const since = last ?? startedAt;
      const hours = (now.getTime() - since.getTime()) / HOUR_MS;
      if (hours > maxHours) {
        report.problems.push({
          key: 'ticks',
          message: last
            ? `Stale data: no Kalshi tick in market_ticks for ${hours.toFixed(1)} hours (threshold ${maxHours})`
            : `Stale data: market_ticks has no rows ${hours.toFixed(1)} hours after api started (threshold ${maxHours})`,
          details: { lastTick: last?.toISOString() ?? null, hours: Number(hours.toFixed(2)), thresholdHours: maxHours },
        });
      } else report.passed.push('ticks');
    });
  }

  if (settings.archiveDueHourEt !== null) {
    const dueHour = settings.archiveDueHourEt;
    const { date, hour } = easternDateAndHour(now);
    if (hour >= dueHour) {
      await attempt('archive', async () => {
        if (!(await tableExists(db, 'signal_archive'))) {
          report.missingTables.push('signal_archive');
          return;
        }
        const rows = await db.$queryRaw<Array<{ present: boolean }>>`SELECT EXISTS (SELECT 1 FROM signal_archive WHERE day = ${date}::date) AS present`;
        if (rows[0]?.present !== true) {
          report.problems.push({
            key: 'archive',
            message: `Stale data: no signal_archive row for ${date} by ${dueHour}:00 Eastern`,
            details: { day: date, dueHourEt: dueHour },
          });
        } else report.passed.push('archive');
      });
    }
  }

  if (settings.dbSizeAlertBytes !== null) {
    const limit = settings.dbSizeAlertBytes;
    await attempt('db-size', async () => {
      const rows = await db.$queryRaw<Array<{ bytes: bigint | number }>>`SELECT pg_database_size(current_database())::bigint AS bytes`;
      const bytes = Number(rows[0]?.bytes ?? 0);
      if (bytes > limit) {
        report.problems.push({
          key: 'db-size',
          message: `Database is ${megabytes(bytes)} MB, past the ${megabytes(limit)} MB alert line`,
          details: { sizeMb: megabytes(bytes), alertMb: megabytes(limit) },
        });
      } else report.passed.push('db-size');
    });
  }

  if (settings.news2028MaxHours !== null) {
    const maxHours = settings.news2028MaxHours;
    await attempt('news-2028', async () => {
      const [good] = await db.$queryRaw<Array<{ last: Date | null }>>`
        SELECT max(run.completed_at) AS last FROM ingestion_runs run JOIN data_sources source ON source.id = run.source_id
        WHERE source.key = ${NEWS_2028_SOURCE_KEY} AND run.status = 'SUCCEEDED'`;
      const last = good?.last ? new Date(good.last) : null;
      const hours = (now.getTime() - (last ?? startedAt).getTime()) / HOUR_MS;
      if (hours <= maxHours) {
        report.passed.push('news-2028');
        return;
      }
      const [newest] = await db.$queryRaw<Array<{ status: string; reason: string | null }>>`
        SELECT run.status::text AS status, run.error_summary AS reason FROM ingestion_runs run JOIN data_sources source ON source.id = run.source_id
        WHERE source.key = ${NEWS_2028_SOURCE_KEY} ORDER BY run.started_at DESC LIMIT 1`;
      const ended = newest?.status === 'FAILED' ? 'failed' : newest?.status === 'CANCELLED' ? 'was skipped' : null;
      report.problems.push({
        key: 'news-2028',
        message: `${last
          ? `Stale data: the last good search for 2028 news was ${hours.toFixed(1)} hours ago (threshold ${maxHours})`
          : `Stale data: no search for 2028 news has succeeded ${hours.toFixed(1)} hours after api started (threshold ${maxHours})`}${
          ended ? `. The newest one ${ended}: ${newest.reason ? maskSecrets(newest.reason).slice(0, 300) : 'no reason was saved'}` : ''}`,
        details: { lastGoodSearch: last?.toISOString() ?? null, hours: Number(hours.toFixed(2)), thresholdHours: maxHours, newestRun: newest?.status ?? null },
      });
    });
  }

  return report;
}

/** How often a problem that persists is reported again. */
export const REPEAT_ALERT_MS = 6 * HOUR_MS;

/**
 * Runs the checks and decides what to say: a new problem alerts at once, one that persists alerts again every six hours,
 * and one that clears is logged once. A missing table is logged once per process.
 */
export class StaleDataMonitor {
  private readonly alerted = new Map<CheckKey, number>();
  private readonly toldMissing = new Set<string>();

  constructor(
    private readonly db: RawQueryable,
    private readonly settings: Settings,
    private readonly startedAt: Date = new Date(),
    private readonly alert: (key: string, message: string, details: Record<string, string | number | null>) => void = reportAlert,
  ) {}

  async run(now: Date = new Date()): Promise<FreshnessReport> {
    const report = await checkFreshness(this.db, this.settings, now, this.startedAt);

    for (const table of report.missingTables) {
      if (this.toldMissing.has(table)) continue;
      this.toldMissing.add(table);
      console.log(`🩺 Stale-data check: ${table} doesn't exist yet, so it isn't checked`);
    }
    for (const { key, reason } of report.failed) console.warn(`⚠️  Stale-data check (${key}) could not run: ${reason}`);

    for (const problem of report.problems) {
      const last = this.alerted.get(problem.key);
      if (last !== undefined && now.getTime() - last < REPEAT_ALERT_MS) continue;
      this.alerted.set(problem.key, now.getTime());
      this.alert(problem.key, problem.message, problem.details);
    }
    for (const key of report.passed) {
      if (!this.alerted.delete(key)) continue;
      console.log(`✅ Stale-data check (${key}) is back to normal`);
    }
    return report;
  }
}

/** Every 30 minutes, and 5 minutes after boot. Called from the scheduler. */
export function scheduleStaleDataCheck(db: RawQueryable, settings: Settings): void {
  const anyCheck = settings.ticksMaxHours !== null || settings.archiveDueHourEt !== null || settings.dbSizeAlertBytes !== null || settings.news2028MaxHours !== null;
  if (!settings.enabled || !anyCheck) {
    console.log('Stale-data check disabled: STALE_DATA_ALERTS_ENABLED is off or every threshold is off');
    return;
  }
  const monitor = new StaleDataMonitor(db, settings);
  const run = () => void monitor.run().catch((error) => console.warn('⚠️  Stale-data check failed:', error instanceof Error ? error.message : error));
  cron.schedule('*/30 * * * *', run, { timezone: 'America/New_York' });
  setTimeout(run, 5 * 60_000).unref();
  const parts = [
    settings.ticksMaxHours !== null ? `ticks within ${settings.ticksMaxHours} h` : 'ticks off (no live feed or turned off)',
    settings.archiveDueHourEt !== null ? `archive by ${settings.archiveDueHourEt}:00 ET` : 'archive off',
    settings.dbSizeAlertBytes !== null ? `database under ${megabytes(settings.dbSizeAlertBytes)} MB` : 'size off',
    settings.news2028MaxHours !== null ? `2028 news within ${settings.news2028MaxHours} h` : '2028 news off',
  ];
  console.log(`🩺 Stale-data check: every 30 minutes and 5 minutes after boot (${parts.join(', ')})\n`);
}

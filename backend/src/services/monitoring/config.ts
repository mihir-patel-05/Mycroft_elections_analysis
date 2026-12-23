/**
 * Monitoring settings (specs/014-monitoring). Read here rather than in config/env.ts so the feature stays in one place.
 * Everything is off or harmless when unset: no DSN means no Sentry, and the stale-data thresholds have safe defaults.
 */
import { z } from 'zod';

/** A positive number, or `off` (also `0` or empty) to turn that check off. */
const threshold = (fallback: number) =>
  z
    .string()
    .trim()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return fallback;
      if (value === '' || value.toLowerCase() === 'off') return null;
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0) {
        // Without the value: this is logged, and another setting's secret can be pasted here by mistake.
        ctx.addIssue({ code: 'custom', message: 'expected a number or "off"' });
        return z.NEVER;
      }
      return number === 0 ? null : number;
    });

const schema = z.object({
  SENTRY_DSN: z.string().trim().optional(),
  SENTRY_RELEASE: z.string().trim().optional(),
  SENTRY_ENVIRONMENT: z.string().trim().optional(),
  RAILWAY_GIT_COMMIT_SHA: z.string().trim().optional(),
  RAILWAY_ENVIRONMENT_NAME: z.string().trim().optional(),
  NODE_ENV: z.string().trim().optional(),
  KALSHI_LIVE_ENABLED: z.string().trim().optional(),
  STALE_DATA_ALERTS_ENABLED: z.enum(['true', 'false']).default('true'),
  STALE_TICKS_MAX_HOURS: threshold(6),
  SIGNAL_ARCHIVE_DUE_HOUR_ET: threshold(12).refine(
    (hour) => hour === null || (Number.isInteger(hour) && hour >= 1 && hour <= 23),
    'expected an hour from 1 to 23, or "off"',
  ),
  // 70% of the 5 GiB volume (Phase_dev.md section 15).
  DB_SIZE_ALERT_MB: threshold(3584),
  NEWS_2028_ENABLED: z.string().trim().optional(),
  // The search runs once a day, so this is a day and a half (specs/021-2028-news R14).
  NEWS_2028_MAX_HOURS: threshold(36),
});

export interface MonitoringConfig {
  sentry: { dsn: string; release: string | undefined; environment: string } | null;
  staleData: {
    enabled: boolean;
    /** Hours without a new market_ticks row before alerting; null when off or when the live feed is off. */
    ticksMaxHours: number | null;
    /** Hour of the day, Eastern, by which today's signal_archive row must exist; null when off. */
    archiveDueHourEt: number | null;
    /** Database size that alerts, in bytes; null when off. */
    dbSizeAlertBytes: number | null;
    /** Hours since the last good search for 2028 news before alerting; null when off or when that news is off. */
    news2028MaxHours: number | null;
  };
  /** Settings that could not be read, so the caller can log them. Each falls back to its default or off. */
  problems: string[];
}

const blank = (value: string | undefined) => (value ? value : undefined);

export function readMonitoringConfig(source: NodeJS.ProcessEnv = process.env): MonitoringConfig {
  const problems: string[] = [];
  // Parse field by field, so one bad value turns off only its own setting instead of the whole feature.
  const input: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    const parsed = (field as z.ZodType).safeParse(source[key]);
    if (parsed.success) input[key] = parsed.data;
    else {
      problems.push(`${key}: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
      input[key] = key === 'STALE_DATA_ALERTS_ENABLED' ? 'true' : null;
    }
  }
  const settings = input as z.infer<typeof schema>;

  const dsn = blank(settings.SENTRY_DSN);
  const feedOn = settings.KALSHI_LIVE_ENABLED === 'true';
  return {
    sentry: dsn
      ? {
          dsn,
          release: blank(settings.SENTRY_RELEASE) ?? blank(settings.RAILWAY_GIT_COMMIT_SHA),
          environment:
            blank(settings.SENTRY_ENVIRONMENT) ?? blank(settings.RAILWAY_ENVIRONMENT_NAME) ?? blank(settings.NODE_ENV) ?? 'development',
        }
      : null,
    staleData: {
      enabled: settings.STALE_DATA_ALERTS_ENABLED === 'true',
      ticksMaxHours: feedOn ? settings.STALE_TICKS_MAX_HOURS : null,
      archiveDueHourEt: settings.SIGNAL_ARCHIVE_DUE_HOUR_ET,
      dbSizeAlertBytes: settings.DB_SIZE_ALERT_MB === null ? null : settings.DB_SIZE_ALERT_MB * 1024 * 1024,
      news2028MaxHours: settings.NEWS_2028_ENABLED === 'true' ? settings.NEWS_2028_MAX_HOURS : null,
    },
    problems,
  };
}

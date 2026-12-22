/**
 * Apify spend caps. Spend is the sum of `costUsd` in the news source's
 * ingestion_runs metadata: the last 24 hours against NEWS_DAILY_BUDGET_USD,
 * and every run against NEWS_TOTAL_BUDGET_USD. A run that would go over is
 * shrunk to fit, or skipped when too few results would be left to rank.
 *
 * Set a hard monthly usage limit in the Apify console too, as a backstop.
 */
import type { PrismaClient } from '@prisma/client';

export interface BudgetLimits {
  dailyUsd: number;
  totalUsd: number;
}

export interface Spend {
  last24hUsd: number;
  totalUsd: number;
}

export interface RunPlan {
  ok: boolean;
  maxItems: number;
  maxChargeUsd: number;
  estimateUsd: number;
  reason?: string;
}

/** Below this many results, a run cannot tell big stories from small ones. */
export const MIN_ITEMS_PER_RUN = 40;
/** Headroom for start fees and price drift. */
const ESTIMATE_MARGIN = 1.2;

export function remainingUsd(limits: BudgetLimits, spend: Spend): number {
  return Math.max(0, Math.min(limits.dailyUsd - spend.last24hUsd, limits.totalUsd - spend.totalUsd));
}

export interface PlanOptions {
  wantedItems: number;
  pricePer1000Usd: number;
  limits: BudgetLimits;
  spend: Spend;
  /** Fewer results than this are not worth a run. */
  minItems?: number;
  /** What the longer cap is called when it stops a run. */
  totalName?: string;
}

export function planRun(options: PlanOptions): RunPlan {
  const { wantedItems, pricePer1000Usd, limits, spend, minItems = MIN_ITEMS_PER_RUN, totalName = 'total' } = options;
  const perItem = (pricePer1000Usd / 1000) * ESTIMATE_MARGIN;
  const remaining = remainingUsd(limits, spend);
  const affordable = perItem > 0 ? Math.floor(remaining / perItem) : wantedItems;
  const maxItems = Math.min(wantedItems, affordable);
  const round = (usd: number) => Math.round(usd * 10_000) / 10_000;
  if (maxItems < minItems) {
    const which = limits.totalUsd - spend.totalUsd <= limits.dailyUsd - spend.last24hUsd ? totalName : 'daily';
    return {
      ok: false,
      maxItems: 0,
      maxChargeUsd: 0,
      estimateUsd: round(wantedItems * perItem),
      reason: `The ${which} news budget has $${remaining.toFixed(2)} left, enough for ${Math.max(0, affordable)} results (minimum ${minItems})`,
    };
  }
  const estimateUsd = round(maxItems * perItem);
  return { ok: true, maxItems, maxChargeUsd: Math.min(estimateUsd, round(remaining)), estimateUsd };
}

/** `totalDays` counts only the last so many days towards the longer cap; without it, every run counts. */
export async function loadSpend(db: PrismaClient, sourceId: string, now: Date = new Date(), totalDays?: number): Promise<Spend> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const totalSince = totalDays === undefined ? new Date(0) : new Date(now.getTime() - totalDays * 24 * 60 * 60 * 1000);
  // The column has no time zone and holds UTC. Without this, the database session's own zone would shift both windows.
  const [row] = await db.$queryRaw<Array<{ last24h: number | null; total: number | null }>>`
    SELECT
      SUM(CASE WHEN "created_at" >= ${since}::timestamptz AT TIME ZONE 'UTC' THEN ("metadata"->>'costUsd')::float8 END) AS "last24h",
      SUM(CASE WHEN "created_at" >= ${totalSince}::timestamptz AT TIME ZONE 'UTC' THEN ("metadata"->>'costUsd')::float8 END) AS "total"
    FROM "ingestion_runs"
    WHERE "source_id" = ${sourceId} AND jsonb_typeof("metadata"->'costUsd') = 'number'
  `;
  return { last24hUsd: Number(row?.last24h ?? 0), totalUsd: Number(row?.total ?? 0) };
}

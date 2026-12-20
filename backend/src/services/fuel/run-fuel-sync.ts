/**
 * One EIA fuel price sync under its own lease, shared by the CLI and the schedule.
 */
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { acquireSyncLease, releaseSyncLease, SyncAlreadyRunningError } from '../sync-lock.service.js';
import { EiaClient } from './eia-client.js';
import { EIA_SOURCE_KEY } from './fuel-catalog.js';
import { syncFuel, type FuelSyncStats } from './fuel-sync.js';

export const FUEL_LEASE = 'eia-fuel';

export async function runFuelSync(): Promise<FuelSyncStats> {
  if (!env.EIA_API_KEY) throw new Error('EIA_API_KEY is not configured; get a free key at https://www.eia.gov/opendata/register.php');
  const token = await acquireSyncLease(FUEL_LEASE, 15 * 60 * 1000);
  if (!token) throw new SyncAlreadyRunningError();
  try {
    return await syncFuel(prisma, new EiaClient({ apiKey: env.EIA_API_KEY, baseUrl: env.EIA_API_BASE_URL }));
  } finally {
    await releaseSyncLease(FUEL_LEASE, token);
  }
}

/** The log line for one run. It quotes the first failure, so a refusal by EIA and a bad key don't look the same. */
export function fuelSyncLine(why: string, stats: FuelSyncStats): string {
  const [first] = stats.failures;
  return `⛽ Fuel sync (${why}) ${stats.status}: ${stats.inserted} new weeks, ${stats.failures.length} series failed${first ? ` (first ${first.eiaId}: ${first.error})` : ''}`;
}

/** True when the last run wrote every series and finished within `maxAgeMs`, so a restart need not ask EIA again. */
export async function fuelSyncIsCurrent(maxAgeMs: number, { now = new Date(), sourceKey = EIA_SOURCE_KEY } = {}): Promise<boolean> {
  const source = await prisma.dataSource.findUnique({ where: { key: sourceKey }, select: { healthStatus: true, lastSuccessfulAt: true } });
  return source?.healthStatus === 'CURRENT' && !!source.lastSuccessfulAt && now.getTime() - source.lastSuccessfulAt.getTime() < maxAgeMs;
}

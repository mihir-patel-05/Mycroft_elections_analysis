import type { Request, Response } from 'express';
import { electionService } from '../services/election.service.js';
import { acquireSyncLease, releaseSyncLease } from '../services/sync-lock.service.js';
import { failWithReference } from '../utils/error-answers.js';

/** The cycles Whitehall covers. A year outside the list would put races nobody asked for on the public site. */
const CYCLES = [2026, 2028];
const LEASE = 'fec-full';
// Generation takes minutes; a lease left by a crashed process should not hold up the next full sync for long.
const LEASE_MS = 30 * 60 * 1000;

/**
 * Both routes that generate elections (/api/admin/generate-elections and /api/elections/generate). Takes the full FEC
 * sync's lease, because that sync does the same work and two runs at once would each add the same missing race.
 */
export async function answerGenerateElections(req: Request, res: Response): Promise<void> {
  const cycle = req.query.cycle === undefined ? 2026 : Number(req.query.cycle);
  if (!CYCLES.includes(cycle)) {
    res.status(400).json({ error: `Choose a cycle: ${CYCLES.join(' or ')}` });
    return;
  }

  try {
    const lease = await acquireSyncLease(LEASE, LEASE_MS);
    if (!lease) {
      res.status(409).json({ error: 'A full sync or another run is in progress. Try again when it has finished.' });
      return;
    }
    try {
      const result = await electionService.generateElections(cycle);
      res.json({ message: `Successfully generated elections for cycle ${cycle}`, cycle, ...result });
    } finally {
      await releaseSyncLease(LEASE, lease);
    }
  } catch (error) {
    failWithReference(res, 'Failed to generate elections', error);
  }
}

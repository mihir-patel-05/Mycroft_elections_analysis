import { Request, Response } from 'express';
import { candidateService } from '../services/candidate.service.js';
import { financeService } from '../services/finance.service.js';
import { lobbyService } from '../services/lobby.service.js';
import { clientKey } from '../utils/client-key.js';
import { answerIfBusy } from '../utils/error-answers.js';
import { LoadCache } from '../utils/load-cache.js';
import { candidatesQuery, cycleQuery, pagedCycleQuery, queryProblem } from '../utils/query-params.js';
import { logError } from '../utils/safe-error.js';

/**
 * The two breakdowns read a candidate's itemized receipts and disbursements, which the FEC sync adds to a few times a
 * week. Kept 15 minutes per candidate and cycle; at most two are worked out at once, so they can't fill the database pool.
 * The visitors who wait take turns.
 */
const breakdowns = new LoadCache<unknown>({ ttlMs: 15 * 60 * 1000, maxKeys: 2000, maxConcurrent: 2, maxWaitingPerVisitor: 20 });
const breakdownKey = (kind: 'finances' | 'lobbies', id: string, cycle: number) => `${kind}:${cycle}:${id}`;

/** Whether this request's breakdown is already in memory, or being worked out for someone else. */
export function breakdownIsKept(kind: 'finances' | 'lobbies', req: Request): boolean {
  const query = cycleQuery.safeParse(req.query);
  return query.success && breakdowns.has(breakdownKey(kind, req.params.id, query.data.cycle ?? 2026));
}

export class CandidateController {
  /**
   * GET /api/candidates
   * Get candidates with filters and pagination
   * Query params:
   * - search: Search by candidate name (case-insensitive)
   * - state: Filter by state (e.g., "CA", "TX")
   * - office: Filter by office (e.g., "HOUSE", "SENATE")
   * - party: Filter by party (e.g., "DEM", "REP")
   * - cycle: Filter by election cycle (e.g., 2026)
   * - page: Page number (default: 1)
   * - perPage: Results per page (default: 50)
   * - includeFunds: Include aggregated fundraising data (default: false)
   * - hasFinancialData: Filter candidates with financial data available (default: false)
   */
  async getCandidates(req: Request, res: Response): Promise<void> {
    const query = candidatesQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: queryProblem(query.error) });
      return;
    }

    try {
      const result = await candidateService.getCandidates(query.data);

      res.json(result);
    } catch (error: any) {
      logError('Error getting candidates:', error);
      res.status(500).json({ error: 'Failed to fetch candidates' });
    }
  }

  /**
   * GET /api/candidates/:id
   * Get a specific candidate by database ID
   */
  async getCandidateById(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;

      const candidate = await candidateService.getCandidateById(id);

      if (!candidate) {
        res.status(404).json({ error: 'Candidate not found' });
        return;
      }

      res.json(candidate);
    } catch (error: any) {
      logError('Error getting candidate:', error);
      res.status(500).json({ error: 'Failed to fetch candidate' });
    }
  }

  /**
   * GET /api/candidates/fec/:candidateId
   * Get a specific candidate by FEC candidate ID
   */
  async getCandidateByCandidateId(req: Request, res: Response): Promise<void> {
    try {
      const { candidateId } = req.params;

      const candidate = await candidateService.getCandidateByCandidateId(candidateId);

      if (!candidate) {
        res.status(404).json({ error: 'Candidate not found' });
        return;
      }

      res.json(candidate);
    } catch (error: any) {
      logError('Error getting candidate:', error);
      res.status(500).json({ error: 'Failed to fetch candidate' });
    }
  }

  /**
   * GET /api/candidates/:id/finances
   * Get financial summary for a candidate
   */
  async getCandidateFinances(req: Request, res: Response): Promise<void> {
    const query = cycleQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: queryProblem(query.error) });
      return;
    }

    try {
      const { id } = req.params;
      const cycle = query.data.cycle ?? 2026;

      // Get candidate and their committees
      const candidate = await candidateService.getCandidateById(id);

      if (!candidate || !('committees' in candidate)) {
        res.status(404).json({ error: 'Candidate not found' });
        return;
      }

      // Get financial summaries for all committees
      const financialData = await Promise.all(
        candidate.committees.map(async (committee: any) => {
          const summary = await financeService.getFinancialSummary(
            committee.committeeId,
            cycle
          );
          return {
            committee,
            summary,
          };
        })
      );

      res.json({
        candidate: {
          id: candidate.id,
          candidateId: candidate.candidateId,
          name: candidate.name,
        },
        finances: financialData,
      });
    } catch (error: any) {
      logError('Error getting candidate finances:', error);
      res.status(500).json({ error: 'Failed to fetch candidate finances' });
    }
  }

  /**
   * GET /api/candidates/:id/finances/detailed
   * Get detailed financial data including funding sources, top donors, and spending categories
   * Automatically fetches from FEC API if data is missing or stale
   */
  async getCandidateDetailedFinances(req: Request, res: Response): Promise<void> {
    const query = cycleQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: queryProblem(query.error) });
      return;
    }

    try {
      const { id } = req.params;
      const cycleNum = query.data.cycle ?? 2026;

      const detailedFinances = await breakdowns.get(breakdownKey('finances', id, cycleNum), () => financeService.getOrFetchDetailedFinances(id, cycleNum), clientKey(req.ip));

      res.json(detailedFinances);
    } catch (error: any) {
      if (answerIfBusy(res, error)) return;
      logError('Error getting detailed candidate finances:', error);
      
      if (error.message === 'Candidate not found') {
        res.status(404).json({ error: 'Candidate not found' });
        return;
      }
      
      res.status(500).json({ error: 'Failed to fetch detailed finances' });
    }
  }

  /**
   * GET /api/candidates/:id/lobby-breakdown
   * Aggregate the candidate's itemized receipts into industry / lobby buckets
   * (AI, Oil & Gas, Pro-Israel, Pharma, Defense, Crypto, Labor).
   */
  async getCandidateLobbyBreakdown(req: Request, res: Response): Promise<void> {
    const query = cycleQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: queryProblem(query.error) });
      return;
    }

    try {
      const { id } = req.params;
      const cycleNum = query.data.cycle ?? 2026;

      const breakdown = await breakdowns.get(breakdownKey('lobbies', id, cycleNum), () => lobbyService.getLobbyBreakdown(id, cycleNum), clientKey(req.ip));
      res.json(breakdown);
    } catch (error: any) {
      if (answerIfBusy(res, error)) return;
      logError('Error getting lobby breakdown:', error);

      if (error.message === 'Candidate not found') {
        res.status(404).json({ error: 'Candidate not found' });
        return;
      }

      res.status(500).json({ error: 'Failed to compute lobby breakdown' });
    }
  }

  /**
   * GET /api/lobbies
   * Static catalog of supported lobbies (used by UI legends).
   */
  async getLobbyCatalog(_req: Request, res: Response): Promise<void> {
    try {
      res.json({ lobbies: lobbyService.getLobbyCatalog() });
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to fetch lobby catalog' });
    }
  }

  /**
   * GET /api/candidates/:id/receipts
   * Get receipts for a candidate
   */
  async getCandidateReceipts(req: Request, res: Response): Promise<void> {
    const query = pagedCycleQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: queryProblem(query.error) });
      return;
    }

    try {
      const { id } = req.params;
      const { page, perPage, cycle = 2026 } = query.data;

      // Get candidate and their primary committee
      const candidate = await candidateService.getCandidateById(id);

      if (!candidate || !('committees' in candidate) || !candidate.committees.length) {
        res.status(404).json({ error: 'Candidate or committee not found' });
        return;
      }

      const receipts = await financeService.getReceipts({
        committeeIds: candidate.committees.map((committee: any) => committee.committeeId),
        cycle,
        page,
        perPage,
      });

      res.json(receipts);
    } catch (error: any) {
      logError('Error getting candidate receipts:', error);
      res.status(500).json({ error: 'Failed to fetch candidate receipts' });
    }
  }

  /**
   * GET /api/candidates/:id/disbursements
   * Get disbursements for a candidate
   */
  async getCandidateDisbursements(req: Request, res: Response): Promise<void> {
    const query = pagedCycleQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: queryProblem(query.error) });
      return;
    }

    try {
      const { id } = req.params;
      const { page, perPage, cycle = 2026 } = query.data;

      // Get candidate and their primary committee
      const candidate = await candidateService.getCandidateById(id);

      if (!candidate || !('committees' in candidate) || !candidate.committees.length) {
        res.status(404).json({ error: 'Candidate or committee not found' });
        return;
      }

      const disbursements = await financeService.getDisbursements({
        committeeIds: candidate.committees.map((committee: any) => committee.committeeId),
        cycle,
        page,
        perPage,
      });

      res.json(disbursements);
    } catch (error: any) {
      logError('Error getting candidate disbursements:', error);
      res.status(500).json({ error: 'Failed to fetch candidate disbursements' });
    }
  }

  /**
   * POST /api/sync/candidates
   * Sync candidates from FEC API
   */
  async syncCandidates(req: Request, res: Response): Promise<void> {
    try {
      const { state, office, cycle, maxPages } = req.body;

      const result = await candidateService.syncCandidates({
        state,
        office,
        cycle: cycle ? parseInt(cycle) : undefined,
        maxPages: maxPages ? parseInt(maxPages) : undefined,
      });

      res.json({
        message: 'Candidate sync completed',
        ...result,
      });
    } catch (error: any) {
      logError('Error syncing candidates:', error);
      res.status(500).json({ error: 'Failed to sync candidates' });
    }
  }

  /**
   * POST /api/candidates/:id/sync
   * Manually sync financial data for a single candidate from FEC API
   * Use this to refresh stale data on-demand
   */
  async syncCandidateData(req: Request, res: Response): Promise<void> {
    const query = cycleQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: queryProblem(query.error) });
      return;
    }

    try {
      const { id } = req.params;
      const cycleNum = query.data.cycle ?? 2026;

      // Get candidate
      const candidate = await candidateService.getCandidateById(id);
      if (!candidate) {
        res.status(404).json({ error: 'Candidate not found' });
        return;
      }

      // Sync candidate financials from FEC
      const financeResult = await financeService.syncCandidateFinancials(candidate.candidateId, cycleNum);

      // Sync committees
      const committeeResult = await candidateService.syncCandidateCommittees(candidate.candidateId);
      // So whoever asked for the refresh sees it.
      breakdowns.clear();

      res.json({
        message: `Synced data for ${candidate.name}`,
        financials: financeResult,
        committees: committeeResult,
      });
    } catch (error: any) {
      logError('Error syncing candidate data:', error);
      res.status(500).json({ error: 'Failed to sync candidate data' });
    }
  }
}

export const candidateController = new CandidateController();

import { fecClient, FECKeysetBatch, FECKeysetCursor } from '../config/fec-client.js';
import { logError } from '../utils/safe-error.js';

// FEC API Response Types
export interface FECCandidate {
  candidate_id: string;
  name: string;
  party?: string;
  party_full?: string;
  office?: string;
  office_full?: string;
  state?: string;
  district?: string;
  incumbent_challenge?: string;
  incumbent_challenge_full?: string;
  candidate_status?: string;
  active_through?: number;
  cycles?: number[];
  election_years?: number[];
}

export interface FECCommittee {
  committee_id: string;
  name: string;
  committee_type?: string;
  committee_type_full?: string;
  designation?: string;
  designation_full?: string;
  candidate_ids?: string[];
  party?: string;
  party_full?: string;
  state?: string;
}

export interface FECFinancialSummary {
  committee_id: string;
  cycle: number;
  total_receipts?: number;
  total_disbursements?: number;
  cash_on_hand_end_period?: number;
  debts_owed_by_committee?: number;
  coverage_end_date?: string;
  last_cash_on_hand_end_period?: number;
  last_debts_owed_by_committee?: number;
}

export interface FECCandidateTotals {
  candidate_id: string;
  cycle: number;
  candidate_election_year?: number;

  // Receipt totals
  receipts?: number;
  contributions?: number;
  individual_contributions?: number;
  individual_itemized_contributions?: number;
  individual_unitemized_contributions?: number;
  other_political_committee_contributions?: number;
  political_party_committee_contributions?: number;
  candidate_contribution?: number;
  other_receipts?: number;
  transfers_from_affiliated_committee?: number;
  loans_received?: number;
  loans_received_from_candidate?: number;
  other_loans_received?: number;
  federal_funds?: number;

  // Disbursement totals
  disbursements?: number;
  operating_expenditures?: number;
  transfers_to_other_authorized_committee?: number;
  fundraising_disbursements?: number;
  exempt_legal_accounting_disbursement?: number;
  loan_repayments_made?: number;
  repayments_loans_made_by_candidate?: number;
  repayments_other_loans?: number;
  other_disbursements?: number;

  // Refunds
  contribution_refunds?: number;
  refunded_individual_contributions?: number;
  refunded_other_political_committee_contributions?: number;
  refunded_political_party_committee_contributions?: number;

  // Offsets
  offsets_to_operating_expenditures?: number;
  total_offsets_to_operating_expenditures?: number;
  offsets_to_fundraising_expenditures?: number;
  offsets_to_legal_accounting?: number;

  // Net calculations
  net_contributions?: number;
  net_operating_expenditures?: number;

  // End of period data
  last_cash_on_hand_end_period?: number;
  last_debts_owed_by_committee?: number;
  last_debts_owed_to_committee?: number;

  // Legacy field names (for compatibility)
  cash_on_hand_end_period?: number;
  debts_owed_by_committee?: number;

  // Coverage dates and metadata
  coverage_start_date?: string;
  coverage_end_date?: string;
  transaction_coverage_date?: string;
  last_report_year?: number;
  last_report_type_full?: string;
  last_beginning_image_number?: string;
  election_full?: boolean;
}

/**
 * One campaign committee's totals for a two-year cycle, from /totals/house-senate/.
 * Same fields as /candidate/{id}/totals/, which sums a candidate's authorized
 * committees.
 */
export interface FECCommitteeTotals extends Omit<FECCandidateTotals, 'candidate_id'> {
  committee_id: string;
  committee_designation?: string;
}

/**
 * One row of /candidates/totals/: a candidate's identity plus headline totals
 * for one cycle. The source breakdown (party, self-funding, unitemized
 * individuals) comes from the committee totals instead (FECCommitteeTotals).
 */
export interface FECCandidateTotalsSummary extends FECCandidate {
  cycle: number;
  candidate_election_year?: number;
  candidate_inactive?: boolean;
  receipts?: number;
  disbursements?: number;
  // OpenFEC returns these two as decimal strings on this endpoint.
  cash_on_hand_end_period?: number | string;
  debts_owed_by_committee?: number | string;
  individual_itemized_contributions?: number;
  other_political_committee_contributions?: number;
  transfers_from_other_authorized_committee?: number;
  coverage_start_date?: string;
  coverage_end_date?: string;
}

export interface FECReceipt {
  sub_id?: string | number;
  transaction_id?: string;
  file_number?: number;
  amendment_indicator?: string;
  two_year_transaction_period?: number;
  memoed_subtotal?: boolean;
  committee: {
    committee_id: string;
    name?: string;
  };
  contributor_name?: string;
  contributor_committee_id?: string;
  contributor_state?: string;
  contributor_city?: string;
  contributor_employer?: string;
  contributor_occupation?: string;
  contribution_receipt_amount?: number;
  contribution_receipt_date?: string;
  receipt_type?: string;
  receipt_type_full?: string;
  image_number?: string;
}

export interface FECDisbursement {
  sub_id?: string | number;
  transaction_id?: string;
  file_number?: number;
  amendment_indicator?: string;
  two_year_transaction_period?: number;
  memoed_subtotal?: boolean;
  committee: {
    committee_id: string;
    name?: string;
  };
  recipient_name?: string;
  disbursement_type?: string;
  disbursement_type_description?: string;
  disbursement_amount?: number;
  disbursement_date?: string;
  disbursement_description?: string;
  image_number?: string;
}

/**
 * Service for interacting with the FEC API
 */
export class FECApiService {
  /**
   * Get candidates by state and cycle
   */
  async getCandidates(params: {
    state?: string;
    office?: string;
    cycle?: number;
    page?: number;
    perPage?: number;
  }): Promise<FECCandidate[]> {
    const { state, office, cycle, page = 1, perPage = 100 } = params;

    const response = await fecClient.get<FECCandidate>('/candidates/', {
      params: {
        state,
        office,
        election_year: cycle,
        page,
        per_page: perPage,
      },
    });

    return response.data.results;
  }

  /**
   * Get all candidates for a specific state and cycle
   */
  async getAllCandidates(params: {
    state?: string;
    office?: string;
    cycle?: number;
    maxPages?: number;
  }): Promise<FECCandidate[]> {
    const { state, office, cycle, maxPages = 10 } = params;

    return fecClient.getAll<FECCandidate>(
      '/candidates/',
      {
        state,
        office,
        election_year: cycle,
      },
      maxPages
    );
  }

  /**
   * OpenFEC's name search for one state and chamber, any election year. The ballot sync uses
   * it for nominees the totals sync never loaded.
   */
  async searchCandidates(params: { name: string; state: string; office: 'H' | 'S' }): Promise<FECCandidate[]> {
    const response = await fecClient.get<FECCandidate>('/candidates/', {
      params: { q: params.name, state: params.state, office: params.office, per_page: 50 },
    });
    return response.data.results;
  }

  /**
   * Get a specific candidate by ID
   */
  async getCandidateById(candidateId: string): Promise<FECCandidate | null> {
    try {
      const response = await fecClient.get<FECCandidate>(`/candidate/${candidateId}/`);
      return response.data.results[0] || null;
    } catch (error) {
      logError(`Error fetching candidate ${candidateId}:`, error);
      return null;
    }
  }

  /**
   * Get committees for a candidate
   */
  async getCommittees(candidateId: string, maxPages: number = 10): Promise<FECCommittee[]> {
    return fecClient.getAll<FECCommittee>(
      `/candidate/${candidateId}/committees/`,
      {},
      maxPages,
    );
  }

  /**
   * Get financial totals directly for a candidate (aggregated across all committees)
   */
  async getCandidateTotals(candidateId: string, cycle?: number): Promise<FECCandidateTotals[]> {
    const response = await fecClient.get<FECCandidateTotals>(`/candidate/${candidateId}/totals/`, {
      params: cycle ? { cycle } : {},
    });
    return response.data.results;
  }

  /**
   * Every active candidate for one office and election year, with headline
   * totals, 100 per request. A whole chamber is ~40 requests, so there is no
   * page cap here: a partial candidate list would silently drop races.
   */
  async getCandidateTotalsSummaries(params: {
    office: 'H' | 'S';
    electionYear: number;
  }): Promise<FECCandidateTotalsSummary[]> {
    return fecClient.getAll<FECCandidateTotalsSummary>(
      '/candidates/totals/',
      {
        office: params.office,
        election_year: params.electionYear,
        is_active_candidate: true,
        sort: 'name',
      },
      Infinity,
    );
  }

  /**
   * Every House and Senate campaign committee active in a two-year cycle, with
   * the candidate it belongs to (~70 requests), in place of one
   * /candidate/{id}/committees/ request per candidate.
   */
  async getHouseSenateCommittees(cycle: number): Promise<FECCommittee[]> {
    return fecClient.getAll<FECCommittee>(
      '/committees/',
      { cycle, committee_type: ['H', 'S'] },
      Infinity,
    );
  }

  /**
   * Full totals for every principal and authorized House/Senate committee in a
   * two-year cycle (~45 requests), in place of one /candidate/{id}/totals/
   * request per candidate.
   */
  async getHouseSenateCommitteeTotals(cycle: number): Promise<FECCommitteeTotals[]> {
    return fecClient.getAll<FECCommitteeTotals>(
      '/totals/house-senate/',
      { cycle, committee_designation: ['P', 'A'] },
      Infinity,
    );
  }

  /**
   * Every House and Senate pre-general (12G) and post-general (30G) report for
   * a two-year cycle, amendments included.
   */
  async getGeneralElectionReports(cycle: number): Promise<Array<{ committee_id: string; report_type?: string }>> {
    return fecClient.getAll<{ committee_id: string; report_type?: string }>(
      '/reports/house-senate/',
      { cycle, report_type: ['12G', '30G'] },
      Infinity,
    );
  }

  /**
   * Get financial totals for a committee
   */
  async getFinancialSummary(committeeId: string, cycle?: number): Promise<FECFinancialSummary[]> {
    const response = await fecClient.get<FECFinancialSummary>(`/committee/${committeeId}/totals/`, {
      params: cycle ? { cycle } : {},
    });
    return response.data.results;
  }

  /**
   * Get itemized receipts (Schedule A) for a committee
   */
  async getReceipts(params: {
    committeeId: string;
    twoYearTransactionPeriod?: number;
    minDate?: string;
    maxDate?: string;
    lastIndex?: string;
    lastContributionReceiptDate?: string;
    perPage?: number;
  }): Promise<FECReceipt[]> {
    const {
      committeeId,
      twoYearTransactionPeriod,
      minDate,
      maxDate,
      lastIndex,
      lastContributionReceiptDate,
      perPage = 100,
    } = params;

    const response = await fecClient.get<FECReceipt>('/schedules/schedule_a/', {
      params: {
        committee_id: committeeId,
        two_year_transaction_period: twoYearTransactionPeriod,
        min_date: minDate,
        max_date: maxDate,
        last_index: lastIndex,
        last_contribution_receipt_date: lastContributionReceiptDate,
        per_page: perPage,
        sort: '-contribution_receipt_date',
      },
    });

    return response.data.results;
  }

  /**
   * Get all receipts for a committee (limited by maxPages)
   */
  async getAllReceipts(params: {
    committeeId: string;
    twoYearTransactionPeriod?: number;
    minDate?: string;
    maxDate?: string;
    maxPages?: number;
  }): Promise<FECReceipt[]> {
    const { committeeId, twoYearTransactionPeriod, minDate, maxDate, maxPages = 5 } = params;

    return fecClient.getAllKeyset<FECReceipt>(
      '/schedules/schedule_a/',
      {
        committee_id: committeeId,
        two_year_transaction_period: twoYearTransactionPeriod,
        min_date: minDate,
        max_date: maxDate,
        sort: '-contribution_receipt_date',
      },
      maxPages
    );
  }

  async getReceiptBatch(params: {
    committeeId: string;
    twoYearTransactionPeriod?: number;
    minDate?: string;
    maxDate?: string;
    maxPages?: number;
    cursor?: FECKeysetCursor;
  }): Promise<FECKeysetBatch<FECReceipt>> {
    const { committeeId, twoYearTransactionPeriod, minDate, maxDate, maxPages = 5, cursor } = params;

    return fecClient.getKeysetBatch<FECReceipt>(
      '/schedules/schedule_a/',
      {
        committee_id: committeeId,
        two_year_transaction_period: twoYearTransactionPeriod,
        min_date: minDate,
        max_date: maxDate,
        sort: '-contribution_receipt_date',
      },
      maxPages,
      cursor,
    );
  }

  /**
   * Get itemized disbursements (Schedule B) for a committee
   */
  async getDisbursements(params: {
    committeeId: string;
    twoYearTransactionPeriod?: number;
    minDate?: string;
    maxDate?: string;
    lastIndex?: string;
    lastDisbursementDate?: string;
    perPage?: number;
  }): Promise<FECDisbursement[]> {
    const {
      committeeId,
      twoYearTransactionPeriod,
      minDate,
      maxDate,
      lastIndex,
      lastDisbursementDate,
      perPage = 100,
    } = params;

    const response = await fecClient.get<FECDisbursement>('/schedules/schedule_b/', {
      params: {
        committee_id: committeeId,
        two_year_transaction_period: twoYearTransactionPeriod,
        min_date: minDate,
        max_date: maxDate,
        last_index: lastIndex,
        last_disbursement_date: lastDisbursementDate,
        per_page: perPage,
        sort: '-disbursement_date',
      },
    });

    return response.data.results;
  }

  /**
   * Get all disbursements for a committee (limited by maxPages)
   */
  async getAllDisbursements(params: {
    committeeId: string;
    twoYearTransactionPeriod?: number;
    minDate?: string;
    maxDate?: string;
    maxPages?: number;
  }): Promise<FECDisbursement[]> {
    const { committeeId, twoYearTransactionPeriod, minDate, maxDate, maxPages = 5 } = params;

    return fecClient.getAllKeyset<FECDisbursement>(
      '/schedules/schedule_b/',
      {
        committee_id: committeeId,
        two_year_transaction_period: twoYearTransactionPeriod,
        min_date: minDate,
        max_date: maxDate,
        sort: '-disbursement_date',
      },
      maxPages
    );
  }

  async getDisbursementBatch(params: {
    committeeId: string;
    twoYearTransactionPeriod?: number;
    minDate?: string;
    maxDate?: string;
    maxPages?: number;
    cursor?: FECKeysetCursor;
  }): Promise<FECKeysetBatch<FECDisbursement>> {
    const { committeeId, twoYearTransactionPeriod, minDate, maxDate, maxPages = 5, cursor } = params;

    return fecClient.getKeysetBatch<FECDisbursement>(
      '/schedules/schedule_b/',
      {
        committee_id: committeeId,
        two_year_transaction_period: twoYearTransactionPeriod,
        min_date: minDate,
        max_date: maxDate,
        sort: '-disbursement_date',
      },
      maxPages,
      cursor,
    );
  }
}

// Export singleton instance
export const fecApiService = new FECApiService();

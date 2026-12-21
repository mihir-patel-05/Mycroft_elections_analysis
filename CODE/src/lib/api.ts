/**
 * API Client for 2026 Midterms Backend
 * Handles all API requests with error handling and TypeScript types
 */

import type {
  Candidate,
  CandidatesResponse,
  GetCandidatesParams,
  ApiError,
  CandidateFinanceResponse,
  DetailedFinanceResponse,
  LobbyBreakdownResponse,
  Election,
  ElectionsResponse,
  GetElectionsParams,
  StateElectionCountsResponse,
  StateElectionsResponse,
} from '../types/candidate';

import { API_BASE_URL } from './apiBase';

const API_PREFIX = '/api';

/**
 * Generic fetch wrapper with error handling
 */
async function fetchAPI<T>(
  endpoint: string,
  options?: RequestInit
): Promise<T> {
  const url = `${API_BASE_URL}${API_PREFIX}${endpoint}`;
  // Logs name the path only: a query string can hold a visitor's address or search (specs/014-monitoring).
  const path = `${API_PREFIX}${endpoint}`.split(/[?#]/)[0];

  try {
    console.log(`[API] Fetching: ${path}`);

    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });

    // Handle non-OK responses
    if (!response.ok) {
      const errorData: ApiError = await response.json().catch(() => ({
        error: `HTTP ${response.status}: ${response.statusText}`,
      }));

      console.error(`[API Error] ${path}:`, errorData);
      throw new Error(errorData.error || errorData.message || 'API request failed');
    }

    const data = await response.json();
    console.log(`[API Success] ${path}:`, data);

    return data as T;
  } catch (error) {
    // Network errors or other fetch failures
    if (error instanceof Error) {
      console.error(`[API Network Error] ${path}:`, error.message);
      throw error;
    }

    console.error(`[API Unknown Error] ${path}:`, error);
    throw new Error('An unexpected error occurred');
  }
}

/**
 * Build query string from parameters
 */
function buildQueryString(params: object): string {
  const searchParams = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      searchParams.append(key, String(value));
    }
  });

  const queryString = searchParams.toString();
  return queryString ? `?${queryString}` : '';
}

/**
 * Get list of candidates with optional filters and pagination
 *
 * @param params - Optional query parameters
 * @returns Promise<CandidatesResponse> - Paginated list of candidates
 *
 * @example
 * // Get all candidates
 * const candidates = await getCandidates();
 *
 * @example
 * // Get California Senate candidates for 2026 with financial data
 * const candidates = await getCandidates({
 *   state: 'CA',
 *   office: 'SENATE',
 *   cycle: 2026,
 *   includeFunds: true
 * });
 */
export async function getCandidates(
  params?: GetCandidatesParams
): Promise<CandidatesResponse> {
  const queryString = params ? buildQueryString(params) : '';
  const endpoint = `/candidates${queryString}`;

  return fetchAPI<CandidatesResponse>(endpoint);
}

/**
 * Get a single candidate by ID
 *
 * @param id - Candidate UUID
 * @returns Promise<Candidate> - Full candidate details
 * @throws Error if candidate not found (404)
 *
 * @example
 * const candidate = await getCandidateById('1502a1c0-f0e9-4aeb-b8aa-1b34fc5a7f3e');
 */
export async function getCandidateById(id: string): Promise<Candidate> {
  if (!id || id.trim() === '') {
    throw new Error('Candidate ID is required');
  }

  const endpoint = `/candidates/${id}`;
  return fetchAPI<Candidate>(endpoint);
}

/**
 * Get candidate by FEC candidate ID (e.g., "H6CA52179")
 *
 * @param candidateId - FEC candidate ID
 * @returns Promise<Candidate> - Full candidate details
 * @throws Error if candidate not found (404)
 *
 * @example
 * const candidate = await getCandidateByFecId('H6CA52179');
 */
export async function getCandidateByFecId(candidateId: string): Promise<Candidate> {
  if (!candidateId || candidateId.trim() === '') {
    throw new Error('FEC Candidate ID is required');
  }

  const endpoint = `/candidates/fec/${candidateId}`;
  return fetchAPI<Candidate>(endpoint);
}

/**
 * Get financial data for a candidate
 *
 * @param id - Candidate UUID
 * @param cycle - Election cycle (default: 2026)
 * @returns Promise<CandidateFinanceResponse> - Finance data for candidate's committees
 * @throws Error if candidate not found (404)
 *
 * @example
 * const finances = await getCandidateFinances('1502a1c0-f0e9-4aeb-b8aa-1b34fc5a7f3e');
 */
export async function getCandidateFinances(
  id: string,
  cycle: number = 2026
): Promise<CandidateFinanceResponse> {
  if (!id || id.trim() === '') {
    throw new Error('Candidate ID is required');
  }

  const endpoint = `/candidates/${id}/finances?cycle=${cycle}`;
  return fetchAPI<CandidateFinanceResponse>(endpoint);
}

/**
 * Get detailed financial data for a candidate
 * Includes funding sources breakdown, top donors, and spending categories
 * Automatically fetches from FEC API if data is missing
 *
 * @param id - Candidate UUID
 * @param cycle - Optional election cycle (default: 2026)
 * @returns Promise<DetailedFinanceResponse> - Detailed finance breakdown
 * @throws Error if candidate not found (404)
 *
 * @example
 * const finances = await getCandidateDetailedFinances('1502a1c0-f0e9-4aeb-b8aa-1b34fc5a7f3e');
 */
export async function getCandidateDetailedFinances(
  id: string,
  cycle: number = 2026
): Promise<DetailedFinanceResponse> {
  if (!id || id.trim() === '') {
    throw new Error('Candidate ID is required');
  }

  const endpoint = `/candidates/${id}/finances/detailed?cycle=${cycle}`;
  return fetchAPI<DetailedFinanceResponse>(endpoint);
}

/**
 * Get industry/lobby breakdown of donations for a candidate.
 * Aggregates itemized FEC receipts into curated lobby buckets
 * (AI / Big Tech, Oil & Gas, Pro-Israel, Pharma, Defense, Crypto, Labor).
 */
export async function getCandidateLobbyBreakdown(
  id: string,
  cycle: number = 2026
): Promise<LobbyBreakdownResponse> {
  if (!id || id.trim() === '') {
    throw new Error('Candidate ID is required');
  }

  const endpoint = `/candidates/${id}/lobby-breakdown?cycle=${cycle}`;
  return fetchAPI<LobbyBreakdownResponse>(endpoint);
}

/**
 * Health check endpoint
 *
 * @returns Promise with API health status
 */
export async function checkApiHealth(): Promise<{
  status: string;
  timestamp: string;
  service: string;
}> {
  return fetchAPI('/health');
}

// ============================================================================
// ELECTIONS API
// ============================================================================

/**
 * Get all elections with optional filters
 * @param params - Filter and pagination parameters
 * @returns Paginated elections response
 * @example
 * ```ts
 * const { data, pagination } = await getElections({ state: 'CA', cycle: 2026 });
 * ```
 */
export async function getElections(
  params?: GetElectionsParams
): Promise<ElectionsResponse> {
  const queryParams = new URLSearchParams();

  if (params?.state) queryParams.append('state', params.state);
  if (params?.district) queryParams.append('district', params.district);
  if (params?.officeType) queryParams.append('officeType', params.officeType);
  if (params?.electionType) queryParams.append('electionType', params.electionType);
  if (params?.cycle) queryParams.append('cycle', params.cycle.toString());
  if (params?.page) queryParams.append('page', params.page.toString());
  if (params?.perPage) queryParams.append('perPage', params.perPage.toString());

  const url = `/elections${queryParams.toString() ? `?${queryParams.toString()}` : ''}`;
  return fetchAPI(url);
}

/**
 * Get elections for a specific state
 * @param state - Two-letter state code (e.g., 'CA', 'TX')
 * @param cycle - Election cycle year (default: 2026)
 * @returns State elections response with list of elections
 * @example
 * ```ts
 * const { state, elections, count } = await getElectionsByState('CA', 2026);
 * ```
 */
export async function getElectionsByState(
  state: string,
  cycle?: number
): Promise<StateElectionsResponse> {
  const queryParams = new URLSearchParams();
  if (cycle) queryParams.append('cycle', cycle.toString());

  const url = `/elections/states/${state.toUpperCase()}${
    queryParams.toString() ? `?${queryParams.toString()}` : ''
  }`;
  return fetchAPI(url);
}

/**
 * Get race counts by state for map visualization
 * @param cycle - Election cycle year (default: 2026)
 * @returns Array of state codes with race counts
 * @example
 * ```ts
 * const { cycle, states } = await getStateElectionCounts(2026);
 * // states = [{ state: 'CA', races: 54 }, { state: 'TX', races: 38 }, ...]
 * ```
 */
export async function getStateElectionCounts(
  cycle?: number
): Promise<StateElectionCountsResponse> {
  const queryParams = new URLSearchParams();
  if (cycle) queryParams.append('cycle', cycle.toString());

  const url = `/elections/states/counts${
    queryParams.toString() ? `?${queryParams.toString()}` : ''
  }`;
  return fetchAPI(url);
}

/**
 * Get a single election by ID
 * @param id - Election ID
 * @returns Election details with candidates
 * @example
 * ```ts
 * const election = await getElectionById('abc123');
 * ```
 */
export async function getElectionById(id: string): Promise<Election> {
  return fetchAPI(`/elections/${id}`);
}

// ============================================================================
// DEADLINES API
// ============================================================================

/**
 * Deadline type for upcoming registration and election deadlines
 */
export interface Deadline {
  id: string;
  title: string;
  date: string;
  type: 'registration' | 'election' | 'other';
  states: string[];
  description: string | null;
  urgent: boolean;
}

export interface DeadlinesResponse {
  deadlines: Deadline[];
}

/**
 * Get upcoming deadlines for voter registration and elections
 * @returns List of active upcoming deadlines sorted by date
 * @example
 * ```ts
 * const { deadlines } = await getDeadlines();
 * ```
 */
export async function getDeadlines(): Promise<DeadlinesResponse> {
  return fetchAPI<DeadlinesResponse>('/deadlines');
}

// ============================================================================
// CHAT API
// ============================================================================

/**
 * Chat message interface for AI chat feature
 */
export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

/**
 * Request body for sending chat messages
 */
export interface SendChatMessageRequest {
  message: string;
  sessionId: string;
}

/**
 * Response from chat API
 */
export interface ChatResponse {
  message: string;
  timestamp: string;
  sessionId: string;
}

/**
 * Send a chat message and get AI response
 * @param request - Message and session ID
 * @returns Promise<ChatResponse> - AI response with timestamp
 * @example
 * ```ts
 * const response = await sendChatMessage({
 *   message: "What are the Senate races in California?",
 *   sessionId: "session-123"
 * });
 * ```
 */
export async function sendChatMessage(
  request: SendChatMessageRequest
): Promise<ChatResponse> {
  return fetchAPI<ChatResponse>('/chat', {
    method: 'POST',
    body: JSON.stringify(request),
  });
}

/**
 * Clear chat conversation history
 * @param sessionId - Session ID to clear
 * @returns Promise<{message: string, sessionId: string}>
 * @example
 * ```ts
 * await clearChatHistory("session-123");
 * ```
 */
export async function clearChatHistory(sessionId: string): Promise<{
  message: string;
  sessionId: string;
}> {
  return fetchAPI(`/chat/${sessionId}`, {
    method: 'DELETE',
  });
}

// Export API base URL for reference
export interface DistrictLookupResponse {
  formattedAddress: string;
  accuracyType: string | null;
  location: { lat: number; lng: number };
  congress: 120;
  /** Largest share first; a ZIP or partial address can span districts. District "00" is at-large. */
  districts: Array<{ state: string; district: string; proportion: number }>;
}

/**
 * The 2026 congressional district(s) for an address or ZIP (Geocodio cd120).
 * Each call is billed, so only call it when the user asks for a lookup.
 */
export async function lookupDistrict(address: string): Promise<DistrictLookupResponse> {
  return fetchAPI(`/districts/lookup?${new URLSearchParams({ address: address.trim() })}`);
}

export { API_BASE_URL };

// ============================================================================
// Outside spending (FEC Schedule E independent expenditures)
// ============================================================================

export interface SpendingSplit {
  support: number;
  oppose: number;
  total: number;
}

export interface OutsideSpendingCoverage {
  /** "not_synced" until the first sync finishes; never read that as $0. */
  status: 'not_synced' | 'backfilling' | 'complete';
  lastSyncedAt: string | null;
  latestExpenditureDate: string | null;
}

export interface CandidateOutsideSpending extends SpendingSplit {
  cycle: number;
  candidateId: string;
  candidateName: string | null;
  count: number;
  fromNotices: number;
  bySpender: Array<SpendingSplit & { committeeId: string; committeeName: string }>;
  byType: Array<SpendingSplit & { type: string }>;
  recent: Array<{
    date: string | null;
    committeeId: string;
    committeeName: string;
    amount: number;
    supportOppose: 'S' | 'O';
    description: string | null;
    type: string;
    isNotice: boolean;
    pdfUrl: string | null;
  }>;
  coverage: OutsideSpendingCoverage;
}

export interface RaceOutsideSpending {
  cycle: number;
  state: string;
  office: 'H' | 'S';
  district: string | null;
  candidates: Array<SpendingSplit & { candidateId: string | null; candidateName: string | null }>;
  topSpenders: Array<SpendingSplit & { committeeId: string; committeeName: string }>;
  total: number;
  coverage: OutsideSpendingCoverage;
}

/** Independent expenditures for and against one candidate (VoteInformed or FEC ID). */
export async function getCandidateOutsideSpending(id: string, cycle: number = 2026): Promise<CandidateOutsideSpending> {
  const response = await fetchAPI<{ data: CandidateOutsideSpending }>(`/candidates/${encodeURIComponent(id)}/outside-spending?cycle=${cycle}`);
  return response.data;
}

/** Independent expenditures for and against every candidate in one race. */
export async function getRaceOutsideSpending(params: { state: string; office: 'H' | 'S'; district?: string | null; cycle?: number }): Promise<RaceOutsideSpending> {
  const query = new URLSearchParams({ state: params.state, office: params.office, cycle: String(params.cycle ?? 2026) });
  if (params.office === 'H' && params.district) query.set('district', params.district);
  const response = await fetchAPI<{ data: RaceOutsideSpending }>(`/outside-spending/race?${query}`);
  return response.data;
}

/** The FEC's own independent-expenditure listing, for a "check the filings" link. */
export function fecIndependentExpendituresUrl(params: { cycle?: number; candidateId?: string | null }): string {
  const query = new URLSearchParams({ data_type: 'processed', cycle: String(params.cycle ?? 2026), most_recent: 'true' });
  if (params.candidateId) query.set('candidate_id', params.candidateId);
  return `https://www.fec.gov/data/independent-expenditures/?${query}`;
}

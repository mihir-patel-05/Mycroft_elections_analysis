/** People who filed with the FEC to run for president, for an admin to look through. Nothing here is saved. */
import { env } from '../../config/env.js';
import { fecClient, FecRateLimitedError, isFecAuthError, type FECPaginatedResponse } from '../../config/fec-client.js';
import type { FECCandidate } from '../../services/fec-api.service.js';
import { majorParty } from '../../utils/person-name.js';
import type { FieldParty } from './contracts.js';
import { compareByLastName, nameFromFec, samePerson } from './names.js';

/** One page of the FEC's list, which is also the most it sends at once. */
export const MAX_SUGGESTIONS = 100;

export interface Suggestion {
  name: string;
  /** As filed: "DOE, JANE Q". */
  fecName: string;
  party: FieldParty;
  /** The party as filed, since "O" covers many. */
  partyName: string | null;
  fecCandidateId: string;
  firstFiled: string | null;
  sourceUrl: string;
}
export interface Suggestions {
  suggestions: Suggestion[];
  /** How many active filers who raised money the FEC has, before any are left out. */
  filed: number;
  /** True when the FEC has more than one page, so some are not listed. */
  truncated: boolean;
}

/** The lookup could not be answered. The message is for the admin. */
export class SuggestionsUnavailableError extends Error {
  constructor(message: string, readonly code: 'NOT_CONFIGURED' | 'RATE_LIMITED' | 'FAILED') {
    super(message);
  }
}

type Filer = Pick<FECCandidate, 'candidate_id' | 'name' | 'party' | 'party_full'> & {
  candidate_inactive?: boolean;
  has_raised_funds?: boolean;
  first_file_date?: string | null;
};
export interface FecReader {
  get(endpoint: string, config: { params: Record<string, string | number | boolean> }): Promise<{ data: Pick<FECPaginatedResponse<Filer>, 'pagination' | 'results'> }>;
}

export function suggestionsFrom(filers: Filer[], listed: ReadonlyArray<{ name: string; fecCandidateId: string | null }>): Suggestion[] {
  return filers
    .filter((filer) => /^P\d{8}$/.test(filer.candidate_id) && filer.name?.trim() && !filer.candidate_inactive && filer.has_raised_funds !== false)
    .map((filer) => ({
      name: nameFromFec(filer.name),
      fecName: filer.name,
      party: majorParty(filer.party) ?? 'O' as const,
      partyName: filer.party_full ?? filer.party ?? null,
      fecCandidateId: filer.candidate_id,
      firstFiled: filer.first_file_date?.slice(0, 10) ?? null,
      sourceUrl: `https://www.fec.gov/data/candidate/${filer.candidate_id}/`,
    }))
    .filter((filer) => !listed.some((person) => person.fecCandidateId === filer.fecCandidateId || samePerson(person.name, filer.name)))
    .sort((a, b) => compareByLastName(a.name, b.name))
    .slice(0, MAX_SUGGESTIONS);
}

export async function fecSuggestions(
  cycle: number,
  listed: ReadonlyArray<{ name: string; fecCandidateId: string | null }>,
  { fec = fecClient as FecReader, hasKey = Boolean(env.FEC_API_KEY) }: { fec?: FecReader; hasKey?: boolean } = {},
): Promise<Suggestions> {
  if (!hasKey) throw new SuggestionsUnavailableError('FEC lookups need FEC_API_KEY to be set on the API. You can still add people by hand.', 'NOT_CONFIGURED');
  try {
    const { data } = await fec.get('/candidates/', {
      params: { office: 'P', election_year: cycle, has_raised_funds: true, is_active_candidate: true, sort: 'name', page: 1, per_page: MAX_SUGGESTIONS },
    });
    return { suggestions: suggestionsFrom(data.results, listed), filed: data.pagination.count, truncated: data.pagination.pages > 1 };
  } catch (error) {
    if (error instanceof FecRateLimitedError) {
      throw new SuggestionsUnavailableError('The FEC is limiting our requests right now. Try again in an hour, or add the person by hand.', 'RATE_LIMITED');
    }
    if (isFecAuthError(error)) throw new SuggestionsUnavailableError('The FEC refused our API key. Check FEC_API_KEY, or add the person by hand.', 'NOT_CONFIGURED');
    console.error('[field] FEC lookup failed:', error instanceof Error ? error.message : error);
    throw new SuggestionsUnavailableError('The FEC did not answer. Try again, or add the person by hand.', 'FAILED');
  }
}

/**
 * Custom React hook for fetching candidates
 * Handles loading states, errors, and provides typed data
 */

import { useState, useEffect } from 'react';
import { getCandidates } from '@/lib/api';
import type { Candidate, GetCandidatesParams, PaginationMeta } from '@/types/candidate';

/**
 * Return type for useCandidates hook
 */
interface UseCandidatesReturn {
  candidates: Candidate[];
  loading: boolean;
  error: string | null;
  pagination: PaginationMeta | null;
  refetch: () => void;
}

/**
 * Custom hook to fetch candidates from the API
 *
 * @param params - Optional query parameters for filtering candidates
 * @returns Object containing candidates array, loading state, error state, and refetch function
 *
 * @example
 * // Basic usage
 * const { candidates, loading, error } = useCandidates();
 *
 * @example
 * // With filters
 * const { candidates, loading, error, refetch } = useCandidates({
 *   state: 'CA',
 *   office: 'SENATE',
 *   cycle: 2026,
 *   includeFunds: true
 * });
 */
export default function useCandidates(
  params?: GetCandidatesParams
): UseCandidatesReturn {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const search = params?.search;
  const state = params?.state;
  const office = params?.office;
  const party = params?.party;
  const cycle = params?.cycle;
  const page = params?.page;
  const perPage = params?.perPage;
  const includeFunds = params?.includeFunds;
  const hasFinancialData = params?.hasFinancialData;

  const fetchCandidates = async () => {
    try {
      setLoading(true);
      setError(null);

      const response = await getCandidates(params);
      setCandidates(response.data);
      setPagination(response.pagination);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to fetch candidates';
      setError(errorMessage);

      // Set empty array on error
      setCandidates([]);
      setPagination(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Track if component is mounted to prevent state updates after unmount
    let isMounted = true;

    const loadCandidates = async () => {
      try {
        setLoading(true);
        setError(null);

        const requestParams = {
          search,
          state,
          office,
          party,
          cycle,
          page,
          perPage,
          includeFunds,
          hasFinancialData,
        };

        const response = await getCandidates(requestParams);

        // Only update state if component is still mounted
        if (isMounted) {
          setCandidates(response.data);
          setPagination(response.pagination);
        }
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Failed to fetch candidates';

        if (isMounted) {
          setError(errorMessage);
          setCandidates([]);
          setPagination(null);
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    loadCandidates();

    // Cleanup function to prevent state updates after unmount
    return () => {
      isMounted = false;
    };
  }, [
    search,
    state,
    office,
    party,
    cycle,
    page,
    perPage,
    includeFunds,
    hasFinancialData,
  ]); // Re-fetch when params change

  return {
    candidates,
    loading,
    error,
    pagination,
    refetch: fetchCandidates,
  };
}

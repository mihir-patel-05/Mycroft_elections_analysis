import { useQuery } from "@tanstack/react-query";
import { fetchAccount } from "./api";

export const ACCOUNT_QUERY_KEY = ["account"] as const;

/**
 * Who is signed in: an account, null when signed out, or an error. Checked once per page load, and again when the tab
 * comes back into focus if the last check is more than 5 minutes old, so an expired session is noticed.
 */
export function useAccount({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ACCOUNT_QUERY_KEY,
    queryFn: fetchAccount,
    enabled,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

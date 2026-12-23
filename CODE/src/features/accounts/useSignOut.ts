import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { signOut } from "./api";
import { disableGoogleAutoSelect } from "./googleIdentity";
import { LOGIN_PATH } from "./paths";
import { ACCOUNT_QUERY_KEY } from "./useAccount";

/** Ends the session on the server (or does another `act` that ends it), forgets the account here, and goes to the sign-in page. */
export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (act: () => Promise<void> = signOut) => {
    setPending(true);
    setError(null);
    try {
      await act();
      disableGoogleAutoSelect();
      queryClient.setQueryData(ACCOUNT_QUERY_KEY, null);
      navigate(LOGIN_PATH, { replace: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-out failed.");
    } finally {
      setPending(false);
    }
  }, [navigate, queryClient]);

  return { signOut: run, pending, error };
}

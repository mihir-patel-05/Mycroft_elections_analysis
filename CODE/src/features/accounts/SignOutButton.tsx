import { useAccount } from "./useAccount";
import { useSignOut } from "./useSignOut";

/** "Sign out" for Whitehall's title bar, with the account in its tooltip. Nothing when no one is signed in. */
export function SignOutButton({ className = "btn sm" }: { className?: string }) {
  const account = useAccount();
  const { signOut, pending, error } = useSignOut();
  if (!account.data) return null;
  const { email } = account.data.user;
  return (
    <>
      <button type="button" className={className} onClick={() => void signOut()} disabled={pending} title={`Signed in as ${email}`} aria-label={`Sign out ${email}`}>
        {pending ? "Signing out…" : "Sign out"}
      </button>
      {error ? <span role="alert" className="k">{error}</span> : null}
    </>
  );
}

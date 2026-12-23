import { reportAlert } from './monitoring/sentry.js';

/** Failures in a row on a real account that raise an alert. Well past a mistyped password. */
const ALERT_AT_FAILURES = 10;

export type SignInEvent = 'admin_sign_in' | 'researcher_sign_in' | 'sync_key';

/**
 * One line per attempt, as JSON so it can be searched: what, how it ended, which account (its id, never a name or what
 * was typed) and from where.
 */
export function logSignIn(
  event: SignInEvent, outcome: 'ok' | 'failed' | 'refused', { accountId, address, failures = 0 }: { accountId?: string; address?: string; failures?: number },
): void {
  console.log(JSON.stringify({ event, outcome, accountId: accountId ?? null, address: address ?? null }));
  // Exactly at the threshold, so a long attack is one alert and not thousands; made-up names raise none.
  if (accountId && outcome === 'failed' && failures === ALERT_AT_FAILURES) {
    reportAlert(`${event}_failures`, `${failures} failed sign-ins in a row on one account (${event})`, { accountId });
  }
}

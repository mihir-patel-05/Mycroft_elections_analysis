import { OAuth2Client } from 'google-auth-library';

/** The two names Google signs its ID tokens with. */
export const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

/** What we keep of a Google account: its subject id, email and name, nothing else (specs/015-google-sign-in FR-002). */
export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string | null;
}

/**
 * Why a token was refused. `invalid`: the token failed a check (the caller answers 401). `unavailable`: Google's keys
 * couldn't be fetched (503). The message never contains the token, which carries the person's email.
 */
export class GoogleTokenError extends Error {
  constructor(readonly reason: 'invalid' | 'unavailable') {
    super(reason === 'invalid' ? 'Google ID token refused' : "Google's signing keys could not be fetched");
    this.name = 'GoogleTokenError';
  }
}

/** Google's current public keys, by key id, as PEM. */
export type GoogleKeys = () => Promise<Record<string, string>>;
export type VerifyGoogleIdToken = (idToken: string) => Promise<GoogleIdentity>;

const KEYS_TIMEOUT_MS = 10_000;
// Google's ID tokens are about 1 KB; anything far larger isn't one.
const MAX_TOKEN_LENGTH = 8_192;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function algorithmOf(token: string): unknown {
  try {
    return (JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8')) as { alg?: unknown }).alg;
  } catch {
    return undefined;
  }
}

/**
 * Checks a Google ID token from "Sign in with Google": its signature against Google's keys, that it was issued for
 * `clientId`, by Google, and hasn't expired (google-auth-library allows five minutes of clock skew and refuses a token
 * that claims to last more than a day), and that Google has verified its email.
 *
 * `keys` is for tests: without it the keys come from Google, cached as long as Google's response says.
 */
export function createGoogleIdTokenVerifier({ clientId, keys }: { clientId: string; keys?: GoogleKeys }): VerifyGoogleIdToken {
  const client = new OAuth2Client();
  const googleKeys: GoogleKeys = keys ?? (async () => (await client.getFederatedSignonCertsAsync()).certs as Record<string, string>);

  return async (idToken) => {
    if (typeof idToken !== 'string' || idToken.length > MAX_TOKEN_LENGTH || idToken.split('.').length !== 3) {
      throw new GoogleTokenError('invalid');
    }
    // Google signs ID tokens with RS256 only; refuse any other algorithm before looking further.
    if (algorithmOf(idToken) !== 'RS256') throw new GoogleTokenError('invalid');
    let certs: Record<string, string>;
    try {
      certs = await withTimeout(googleKeys(), KEYS_TIMEOUT_MS);
    } catch {
      throw new GoogleTokenError('unavailable');
    }

    let ticket;
    try {
      ticket = await client.verifySignedJwtWithCertsAsync(idToken, certs, clientId, GOOGLE_ISSUERS);
    } catch {
      // The library's messages quote the whole token; don't pass them on.
      throw new GoogleTokenError('invalid');
    }
    const payload = ticket.getPayload();
    if (!payload || typeof payload.sub !== 'string' || !payload.sub) throw new GoogleTokenError('invalid');
    if (typeof payload.email !== 'string' || !payload.email.includes('@') || payload.email.length > 320) {
      throw new GoogleTokenError('invalid');
    }
    if (payload.email_verified !== true) throw new GoogleTokenError('invalid');

    const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 200) : '';
    return { sub: payload.sub, email: payload.email.toLowerCase(), name: name || null };
  };
}

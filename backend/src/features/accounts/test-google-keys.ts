import { generateKeyPairSync, sign } from 'node:crypto';

/**
 * A stand-in for Google's signing keys, for tests: no network. `token()` signs an ID token shaped like Google's, and
 * `keys` is what the verifier is given instead of Google's published keys.
 */
export function testGoogleKeys(kid = 'test-key-1') {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keys = async () => ({ [kid]: publicKey.export({ type: 'spki', format: 'pem' }).toString() });
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

  function token(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
    const now = Math.floor(Date.now() / 1000);
    const body = {
      iss: 'https://accounts.google.com',
      aud: 'test-client.apps.googleusercontent.com',
      sub: '1100000000000000000001',
      email: 'ann.alder@example.com',
      email_verified: true,
      name: 'Ann Alder',
      picture: 'https://example.com/photo.jpg',
      iat: now,
      exp: now + 3600,
      ...claims,
    };
    const signed = `${encode({ alg: 'RS256', typ: 'JWT', kid, ...header })}.${encode(body)}`;
    return `${signed}.${sign('RSA-SHA256', Buffer.from(signed), privateKey).toString('base64url')}`;
  }

  return { keys, token, clientId: 'test-client.apps.googleusercontent.com' };
}

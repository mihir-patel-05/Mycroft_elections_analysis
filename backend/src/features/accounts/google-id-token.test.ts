import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createGoogleIdTokenVerifier, GoogleTokenError } from './google-id-token.js';
import { testGoogleKeys } from './test-google-keys.js';

const google = testGoogleKeys();
const verify = createGoogleIdTokenVerifier({ clientId: google.clientId, keys: google.keys });
const now = () => Math.floor(Date.now() / 1000);

async function refused(token: string, reason: 'invalid' | 'unavailable' = 'invalid', check = verify) {
  await assert.rejects(check(token), (error: unknown) => {
    assert.ok(error instanceof GoogleTokenError);
    assert.equal(error.reason, reason);
    // The token carries the person's email, so no error repeats it.
    assert.ok(!error.message.includes(token.slice(0, 20)));
    return true;
  });
}

describe("checking a Google ID token (Google's keys mocked, no network)", () => {
  test('a good token gives the subject, email and name, and nothing else', async () => {
    const identity = await verify(google.token());
    assert.deepEqual(identity, { sub: '1100000000000000000001', email: 'ann.alder@example.com', name: 'Ann Alder' });
  });

  test('both of the issuer names Google uses are accepted', async () => {
    assert.equal((await verify(google.token({ iss: 'accounts.google.com' }))).sub, '1100000000000000000001');
  });

  test('a token without a name keeps no name', async () => {
    assert.equal((await verify(google.token({ name: undefined }))).name, null);
  });

  test('a token for another app is refused (audience)', () => refused(google.token({ aud: 'someone-else.apps.googleusercontent.com' })));
  test('a token from another issuer is refused', () => refused(google.token({ iss: 'https://evil.example' })));
  test('an expired token is refused', () => refused(google.token({ iat: now() - 7200, exp: now() - 3600 })));
  test('a token that claims to last more than a day is refused', () => refused(google.token({ exp: now() + 3 * 86_400 })));
  test('an unverified email is refused', () => refused(google.token({ email_verified: false })));
  test('"true" as a string is not a verified email', () => refused(google.token({ email_verified: 'true' })));
  test('a token without an email is refused', () => refused(google.token({ email: undefined })));
  test('a token without a subject is refused', () => refused(google.token({ sub: '' })));

  test('a token signed by another key is refused', async () => {
    const other = testGoogleKeys();
    await refused(other.token());
  });

  test('a token whose body was changed after signing is refused', async () => {
    const [header, , signature] = google.token().split('.');
    const body = Buffer.from(JSON.stringify({ sub: 'someone-else', email: 'x@example.com', email_verified: true })).toString('base64url');
    await refused(`${header}.${body}.${signature}`);
  });

  test('an unsigned token is refused', async () => {
    const [, body] = google.token().split('.');
    const header = Buffer.from(JSON.stringify({ alg: 'none', kid: 'test-key-1' })).toString('base64url');
    await refused(`${header}.${body}.`);
  });

  test('a token signed with another algorithm is refused', async () => {
    await refused(google.token({}, { alg: 'ES256' }));
  });

  test('something that is not a token is refused', async () => {
    await refused('not-a-token');
    await refused('a'.repeat(10_000) + '.b.c');
  });

  test("when Google's keys can't be fetched the answer is 'unavailable', not 'invalid'", async () => {
    const offline = createGoogleIdTokenVerifier({ clientId: google.clientId, keys: async () => { throw new Error('ECONNREFUSED'); } });
    await refused(google.token(), 'unavailable', offline);
  });
});

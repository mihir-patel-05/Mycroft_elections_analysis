import { PrismaClient } from '@prisma/client';

/**
 * The database a test may write to and delete from, or undefined when none is set (the test is then skipped). A test
 * database is on this machine and has a name that says so, so a wrong value in a shell or `.env` file stops the test
 * before it touches a shared database.
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/** `ci_main` and `ci_polls` in CI, `polls_test`, or a throwaway pair such as `review_main` and `review_polls`. */
const TEST_NAME = /^(ci_\w+|\w+_(test|main|polls))$/;

export function testDatabase(name: 'TEST_DATABASE_URL' | 'TEST_POLLS_DATABASE_URL', settings: Record<string, string | undefined> = process.env): string | undefined {
  const value = settings[name];
  if (!value) return undefined;
  // The value can hold a password, so no message quotes it.
  if (!URL.canParse(value)) throw new Error(`${name} is not a database address`);
  const url = new URL(value);
  // "?host=" would send the connection somewhere else than the address says.
  if (!LOCAL_HOSTS.has(url.hostname) || url.searchParams.has('host')) throw new Error(`${name} is not on this machine. Tests delete rows, so they only run against a local database`);
  if (!TEST_NAME.test(url.pathname.slice(1))) throw new Error(`${name} does not name a test database. Tests delete rows: use a throwaway database whose name ends in _test, _main or _polls`);
  return value;
}

/**
 * Waits for a named lock in the test database and returns its release. `npm test` runs files side by side, so files
 * that use the same row, such as the "fec-full" lease, or that publish results in Serializable transactions, hold a
 * lock to take turns. A crashed test's lock goes with its connection.
 */
export async function holdTestLock(databaseUrl: string, name: string): Promise<() => Promise<void>> {
  const url = new URL(databaseUrl);
  // The lock belongs to one connection, so this client has exactly one.
  url.searchParams.set('connection_limit', '1');
  const db = new PrismaClient({ datasources: { db: { url: url.href } } });
  await db.$executeRaw`SELECT pg_advisory_lock(hashtext(${`test:${name}`}))`;
  return () => db.$disconnect();
}

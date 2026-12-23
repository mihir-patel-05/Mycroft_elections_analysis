import type { PrismaClient } from '@prisma/client';
import { isPlaceholder } from '../config/placeholders.js';
import { clearLoginFailures } from './login-throttle.service.js';
import { hashPassword, passwordProblem } from './passwords.js';

export class StaffAccountError extends Error {}

interface SaveOptions {
  /** Turn a disabled account back on. Without it, a disabled account is refused, so a reset can't undo a removal. */
  reactivate?: boolean;
}

async function checkedHash(password: string | undefined, setting: string): Promise<string> {
  const problem = passwordProblem(password);
  if (problem) throw new StaffAccountError(`${setting} ${problem}`);
  if (isPlaceholder(password!)) throw new StaffAccountError(`${setting} is the example value from .env.example; choose a random one`);
  return hashPassword(password!);
}

function refuseDisabled(account: { isActive: boolean } | null, { reactivate = false }: SaveOptions) {
  if (account && !account.isActive && !reactivate) {
    throw new StaffAccountError('This account is disabled. Run again with --reactivate to set the password and turn it back on');
  }
}

/** Creates an admin, or gives an existing one a new password and ends every session made with the old one. */
export async function saveAdmin(
  db: PrismaClient, input: { username: string; password: string | undefined; email?: string }, options: SaveOptions = {},
) {
  const { username, email } = input;
  const passwordHash = await checkedHash(input.password, 'ADMIN_PASSWORD');
  const admin = await db.$transaction(async (tx) => {
    refuseDisabled(await tx.adminUser.findUnique({ where: { username } }), options);
    const saved = await tx.adminUser.upsert({
      where: { username },
      update: { passwordHash, isActive: true },
      create: { username, passwordHash, email },
    });
    await tx.adminSession.deleteMany({ where: { adminUserId: saved.id } });
    return saved;
  });
  await clearLoginFailures(db, 'admin', username);
  return admin;
}

/** The same for a researcher, whose tokens stop working because the account's token version moves on. */
export async function saveResearcher(
  db: PrismaClient, input: { email: string; password: string | undefined; name?: string }, options: SaveOptions = {},
) {
  const email = input.email.toLowerCase();
  const passwordHash = await checkedHash(input.password, 'RESEARCHER_PASSWORD');
  const researcher = await db.$transaction(async (tx) => {
    refuseDisabled(await tx.researcherUser.findUnique({ where: { email } }), options);
    return tx.researcherUser.upsert({
      where: { email },
      update: { passwordHash, isActive: true, tokenVersion: { increment: 1 }, ...(input.name ? { name: input.name } : {}) },
      create: { email, passwordHash, name: input.name ?? null },
    });
  });
  await clearLoginFailures(db, 'researcher', email);
  return researcher;
}

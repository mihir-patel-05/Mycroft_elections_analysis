#!/usr/bin/env tsx
/**
 * Creates a researcher, or resets an existing one's password and signs them out everywhere.
 * Usage: npm run researcher:create -- --email=me@x.com [--name="Jane Doe"] [--reactivate]
 * The password is asked for without showing it, or read from RESEARCHER_PASSWORD. It is not accepted as an argument:
 * arguments stay in the shell's history and show in the process list.
 */

import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { prisma } from '../config/database.js';
import { saveResearcher } from '../services/staff-accounts.js';

function arg(key: string): string | undefined {
  const flag = `--${key}=`;
  const match = process.argv.find(a => a.startsWith(flag));
  return match?.slice(flag.length);
}

/** Asks on the terminal and shows nothing of what is typed. */
function askHidden(question: string): Promise<string> {
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({ input: process.stdin, output: silent, terminal: true });
  process.stdout.write(question);
  return new Promise((resolve) => {
    prompt.question('', (answer) => {
      prompt.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const email = arg('email')?.trim();
  if (!email) {
    throw new Error('Usage: npm run researcher:create -- --email=<email> [--name="Jane Doe"] [--reactivate]');
  }
  if (process.argv.some((value) => value === '--password' || value.startsWith('--password='))) {
    throw new Error('Leave out --password: it would stay in the shell history. The script asks for it, or reads RESEARCHER_PASSWORD. Treat the one just typed as exposed and choose another');
  }
  const password = process.env.RESEARCHER_PASSWORD ?? (process.stdin.isTTY ? await askHidden('Password (at least 16 characters): ') : undefined);

  const user = await saveResearcher(prisma, { email, password, name: arg('name') }, { reactivate: process.argv.includes('--reactivate') });

  console.log('✅ Researcher saved. Any earlier sign-ins were ended.');
  console.log('   id:', user.id);
  console.log('   email:', user.email);
  console.log('   name:', user.name ?? '(none)');
}

main()
  .catch((error) => {
    console.error('❌ Researcher not saved:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

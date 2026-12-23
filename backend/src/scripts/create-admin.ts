#!/usr/bin/env tsx
/**
 * Creates an admin, or resets an existing one's password and ends their open sessions.
 * Usage: npm run admin:create [-- --reactivate]
 * Reads ADMIN_USERNAME (default admin), ADMIN_PASSWORD and ADMIN_EMAIL. A disabled account needs --reactivate.
 */

import { prisma } from '../config/database.js';
import { saveAdmin } from '../services/staff-accounts.js';

async function main() {
  const admin = await saveAdmin(prisma, {
    username: process.env.ADMIN_USERNAME?.trim() || 'admin',
    password: process.env.ADMIN_PASSWORD,
    email: process.env.ADMIN_EMAIL?.trim() || undefined,
  }, { reactivate: process.argv.includes('--reactivate') });

  console.log('✅ Admin saved. Any earlier sessions were ended.');
  console.log('   Username:', admin.username);
  console.log('   User ID:', admin.id);
  console.log('📝 The password was read from ADMIN_PASSWORD and was not logged.');
}

main()
  .catch((error) => {
    console.error('❌ Admin not saved:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

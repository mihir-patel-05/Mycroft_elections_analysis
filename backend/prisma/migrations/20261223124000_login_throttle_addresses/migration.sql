-- The wait on an account name starts only after wrong passwords from many addresses, and not just after a password
-- reset. Additive only.

-- AlterTable
ALTER TABLE "login_throttles" ADD COLUMN "failed_addresses" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "addresses_since" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "open_until" TIMESTAMPTZ(3);

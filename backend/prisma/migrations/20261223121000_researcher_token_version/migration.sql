-- Lets a researcher's sign-out or password change end the tokens already given out. Additive only.

-- AlterTable
ALTER TABLE "researcher_users" ADD COLUMN "token_version" INTEGER NOT NULL DEFAULT 0;

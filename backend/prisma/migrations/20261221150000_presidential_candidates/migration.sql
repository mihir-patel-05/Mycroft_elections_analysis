-- CreateEnum
CREATE TYPE "PresidentialStatus" AS ENUM ('DECLARED', 'EXPLORATORY', 'WITHDRAWN', 'DECLINED', 'NOMINEE');

-- CreateTable
CREATE TABLE "presidential_candidates" (
    "id" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "party" "HistoricalParty" NOT NULL,
    "status" "PresidentialStatus" NOT NULL,
    "status_date" DATE,
    "home_state" CHAR(2),
    "source_url" TEXT NOT NULL,
    "fec_candidate_id" TEXT,
    "notes" TEXT,
    "created_by" TEXT NOT NULL,
    "updated_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "presidential_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "presidential_candidates_cycle_key_key" ON "presidential_candidates"("cycle", "key");


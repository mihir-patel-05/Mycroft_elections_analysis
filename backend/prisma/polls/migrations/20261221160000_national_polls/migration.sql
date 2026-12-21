-- Spec 020: polls with a subject and no race (approval, favorability, generic ballot, 2028 primaries), and VoteHub's own averages. Additive only.
-- AlterTable
ALTER TABLE "polls" ADD COLUMN     "partisan" TEXT;

-- CreateTable
CREATE TABLE "votehub_averages" (
    "series" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "choice" TEXT NOT NULL,
    "pct" DECIMAL(5,2) NOT NULL,
    "lower" DECIMAL(5,2),
    "upper" DECIMAL(5,2),
    "fetched_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "votehub_averages_pkey" PRIMARY KEY ("series","day","choice")
);

-- CreateIndex
CREATE INDEX "polls_poll_type_subject_end_date_idx" ON "polls"("poll_type", "subject", "end_date" DESC);


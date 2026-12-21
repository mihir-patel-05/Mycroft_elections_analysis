-- F-50 (#175): one row per race, signal and day. Insert-only; the primary key includes the day so the table can
-- become a TimescaleDB hypertable later (Phase_dev 5.2). No partitions.
-- CreateTable
CREATE TABLE "signal_archive" (
    "race_key" TEXT NOT NULL,
    "signal" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "value" DECIMAL(12,4) NOT NULL,
    "unit" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "detail" JSONB,
    "captured_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "signal_archive_pkey" PRIMARY KEY ("race_key","signal","day")
);

-- CreateIndex
CREATE INDEX "signal_archive_race_key_day_idx" ON "signal_archive"("race_key", "day");

-- CreateIndex
CREATE INDEX "signal_archive_day_idx" ON "signal_archive"("day");


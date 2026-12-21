-- F-20 (#178): every price change of a followed Kalshi market. Insert-only; the primary key includes the time so the
-- table can become a TimescaleDB hypertable later (Phase_dev 5.2). No partitions.
-- CreateTable
CREATE TABLE "market_ticks" (
    "market_ticker" TEXT NOT NULL,
    "ts" TIMESTAMPTZ(3) NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "event_ticker" TEXT NOT NULL,
    "yes_bid" DECIMAL(5,4),
    "yes_ask" DECIMAL(5,4),
    "last_price" DECIMAL(5,4),
    "volume" DECIMAL(20,2),
    "open_interest" DECIMAL(20,2),
    "dollar_volume" BIGINT,
    "received_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "market_ticks_pkey" PRIMARY KEY ("market_ticker","ts","seq")
);

-- CreateIndex
CREATE INDEX "market_ticks_ts_idx" ON "market_ticks"("ts");


-- CreateEnum
CREATE TYPE "HistoricalOffice" AS ENUM ('PRESIDENT', 'SENATE', 'HOUSE');

-- CreateEnum
CREATE TYPE "HistoricalGeography" AS ENUM ('STATE', 'DISTRICT', 'COUNTY');

-- CreateEnum
CREATE TYPE "HistoricalStage" AS ENUM ('GENERAL', 'RUNOFF');

-- CreateEnum
CREATE TYPE "HistoricalParty" AS ENUM ('D', 'R', 'O');

-- CreateTable
CREATE TABLE "historical_results" (
    "id" TEXT NOT NULL,
    "office" "HistoricalOffice" NOT NULL,
    "year" INTEGER NOT NULL,
    "geography" "HistoricalGeography" NOT NULL,
    "place_id" TEXT NOT NULL,
    "state_code" TEXT NOT NULL,
    "stage" "HistoricalStage" NOT NULL DEFAULT 'GENERAL',
    "special" BOOLEAN NOT NULL DEFAULT false,
    "candidate_name" TEXT NOT NULL,
    "party" "HistoricalParty" NOT NULL,
    "party_detail" TEXT NOT NULL,
    "votes" INTEGER,
    "is_write_in" BOOLEAN NOT NULL DEFAULT false,
    "is_unopposed" BOOLEAN NOT NULL DEFAULT false,
    "is_unofficial" BOOLEAN NOT NULL DEFAULT false,
    "is_first_round" BOOLEAN NOT NULL DEFAULT false,
    "held_in_year" INTEGER,
    "source_id" TEXT NOT NULL,
    "ingestion_run_id" TEXT NOT NULL,
    "raw_artifact_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "historical_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "historical_results_office_year_geography_state_code_idx" ON "historical_results"("office", "year", "geography", "state_code");

-- CreateIndex
CREATE INDEX "historical_results_place_id_year_idx" ON "historical_results"("place_id", "year");

-- CreateIndex
CREATE INDEX "historical_results_ingestion_run_id_idx" ON "historical_results"("ingestion_run_id");

-- CreateIndex
CREATE INDEX "historical_results_raw_artifact_id_idx" ON "historical_results"("raw_artifact_id");

-- CreateIndex
CREATE UNIQUE INDEX "historical_results_office_year_geography_place_id_stage_spe_key" ON "historical_results"("office", "year", "geography", "place_id", "stage", "special", "candidate_name");

-- AddForeignKey
ALTER TABLE "historical_results" ADD CONSTRAINT "historical_results_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "historical_results" ADD CONSTRAINT "historical_results_ingestion_run_id_fkey" FOREIGN KEY ("ingestion_run_id") REFERENCES "ingestion_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "historical_results" ADD CONSTRAINT "historical_results_raw_artifact_id_fkey" FOREIGN KEY ("raw_artifact_id") REFERENCES "raw_artifacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

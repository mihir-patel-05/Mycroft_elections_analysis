-- The tables the 2028 forecasting models write (specs/022-forecast-models). New tables only.

-- CreateEnum
CREATE TYPE "ModelRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "ModelPollStatus" AS ENUM ('AVERAGE', 'TOO_FEW', 'STALE', 'NONE');

-- CreateEnum
CREATE TYPE "ModelForecastStatus" AS ENUM ('FORECAST', 'INSUFFICIENT_DATA');

-- CreateEnum
CREATE TYPE "ModelEvidence" AS ENUM ('NONE', 'THIN', 'GOOD');

-- CreateEnum
CREATE TYPE "ModelBacktestSplit" AS ENUM ('TUNED_ON', 'HELD_OUT');

-- CreateTable
CREATE TABLE "model_runs" (
    "id" TEXT NOT NULL,
    "model_key" TEXT NOT NULL,
    "model_version" TEXT NOT NULL,
    "status" "ModelRunStatus" NOT NULL DEFAULT 'RUNNING',
    "as_of" DATE NOT NULL,
    "election_day" DATE,
    "seed" BIGINT NOT NULL,
    "n_sims" INTEGER,
    "git_commit" TEXT NOT NULL,
    "input_hash" TEXT,
    "input_dates" JSONB NOT NULL DEFAULT '{}',
    "artifacts" JSONB NOT NULL DEFAULT '{}',
    "error_summary" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "model_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_lean" (
    "run_id" TEXT NOT NULL,
    "place" TEXT NOT NULL,
    "lean" DOUBLE PRECISION NOT NULL,
    "sd" DOUBLE PRECISION NOT NULL,
    "elections" INTEGER[],
    "method" TEXT NOT NULL,
    "note" TEXT,

    CONSTRAINT "model_lean_pkey" PRIMARY KEY ("run_id","place")
);

-- CreateTable
CREATE TABLE "model_environment" (
    "run_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "margin" DOUBLE PRECISION,
    "sd" DOUBLE PRECISION,
    "weight" DOUBLE PRECISION NOT NULL,
    "as_of" DATE,
    "source" TEXT NOT NULL,
    "detail" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "model_environment_pkey" PRIMARY KEY ("run_id","key")
);

-- CreateTable
CREATE TABLE "model_poll_averages" (
    "id" BIGSERIAL NOT NULL,
    "run_id" TEXT NOT NULL,
    "office" "HistoricalOffice" NOT NULL,
    "place" TEXT NOT NULL,
    "as_of" DATE NOT NULL,
    "status" "ModelPollStatus" NOT NULL,
    "margin" DOUBLE PRECISION,
    "sd" DOUBLE PRECISION,
    "polls" INTEGER NOT NULL,
    "pollsters" INTEGER NOT NULL,
    "newest_end_date" DATE,
    "method" TEXT NOT NULL,
    "matchup_d" TEXT,
    "matchup_r" TEXT,

    CONSTRAINT "model_poll_averages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_forecast" (
    "run_id" TEXT NOT NULL,
    "office" "HistoricalOffice" NOT NULL,
    "place" TEXT NOT NULL,
    "special" BOOLEAN NOT NULL DEFAULT false,
    "status" "ModelForecastStatus" NOT NULL,
    "mean" DOUBLE PRECISION,
    "low" DOUBLE PRECISION,
    "high" DOUBLE PRECISION,
    "win_probability_d" DOUBLE PRECISION,
    "reason" TEXT,

    CONSTRAINT "model_forecast_pkey" PRIMARY KEY ("run_id","office","place","special")
);

-- CreateTable
CREATE TABLE "model_forecast_totals" (
    "run_id" TEXT NOT NULL,
    "office" "HistoricalOffice" NOT NULL,
    "win_probability_d" DOUBLE PRECISION NOT NULL,
    "win_probability_r" DOUBLE PRECISION NOT NULL,
    "tie_probability" DOUBLE PRECISION NOT NULL,
    "distribution" JSONB NOT NULL,
    "extras" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "model_forecast_totals_pkey" PRIMARY KEY ("run_id","office")
);

-- CreateTable
CREATE TABLE "model_nominee_effects" (
    "run_id" TEXT NOT NULL,
    "candidate_key" TEXT NOT NULL,
    "party" "HistoricalParty" NOT NULL,
    "effect" DOUBLE PRECISION NOT NULL,
    "sd" DOUBLE PRECISION NOT NULL,
    "evidence" "ModelEvidence" NOT NULL,
    "polls" INTEGER NOT NULL,
    "pollsters" INTEGER NOT NULL,
    "home_state" CHAR(2),
    "home_state_effect" DOUBLE PRECISION NOT NULL,
    "published" BOOLEAN NOT NULL,
    "method" TEXT NOT NULL,

    CONSTRAINT "model_nominee_effects_pkey" PRIMARY KEY ("run_id","candidate_key")
);

-- CreateTable
CREATE TABLE "model_backtests" (
    "id" BIGSERIAL NOT NULL,
    "run_id" TEXT NOT NULL,
    "model_version" TEXT NOT NULL,
    "office" "HistoricalOffice" NOT NULL,
    "year" INTEGER NOT NULL,
    "split" "ModelBacktestSplit" NOT NULL,
    "metric" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "rival" TEXT,
    "rival_value" DOUBLE PRECISION,
    "n" INTEGER NOT NULL,

    CONSTRAINT "model_backtests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "model_runs_model_key_published_at_idx" ON "model_runs"("model_key", "published_at" DESC);

-- CreateIndex
CREATE INDEX "model_runs_started_at_idx" ON "model_runs"("started_at");

-- CreateIndex
CREATE UNIQUE INDEX "model_poll_averages_run_id_office_place_as_of_method_matchu_key" ON "model_poll_averages"("run_id", "office", "place", "as_of", "method", "matchup_d", "matchup_r") NULLS NOT DISTINCT;

-- CreateIndex
CREATE UNIQUE INDEX "model_backtests_run_id_model_version_office_year_split_metr_key" ON "model_backtests"("run_id", "model_version", "office", "year", "split", "metric", "rival") NULLS NOT DISTINCT;

-- AddForeignKey
ALTER TABLE "model_lean" ADD CONSTRAINT "model_lean_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "model_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_environment" ADD CONSTRAINT "model_environment_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "model_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_poll_averages" ADD CONSTRAINT "model_poll_averages_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "model_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_forecast" ADD CONSTRAINT "model_forecast_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "model_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_forecast_totals" ADD CONSTRAINT "model_forecast_totals_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "model_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_nominee_effects" ADD CONSTRAINT "model_nominee_effects_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "model_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_backtests" ADD CONSTRAINT "model_backtests_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "model_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- What Prisma does not model. NaN fails every check below, because Postgres sorts it after every number.

-- A finished run says when it finished, and only a finished one can be published.
ALTER TABLE "model_runs" ADD CONSTRAINT "model_runs_completed" CHECK (("status" = 'RUNNING') = ("completed_at" IS NULL));
ALTER TABLE "model_runs" ADD CONSTRAINT "model_runs_published_succeeded" CHECK ("published_at" IS NULL OR "status" = 'SUCCEEDED');
ALTER TABLE "model_runs" ADD CONSTRAINT "model_runs_n_sims_positive" CHECK ("n_sims" > 0);

ALTER TABLE "model_lean" ADD CONSTRAINT "model_lean_points" CHECK ("lean" BETWEEN -100 AND 100 AND "sd" BETWEEN 0 AND 100);

ALTER TABLE "model_environment" ADD CONSTRAINT "model_environment_points" CHECK ("margin" BETWEEN -100 AND 100 AND "sd" BETWEEN 0 AND 100);
ALTER TABLE "model_environment" ADD CONSTRAINT "model_environment_weight" CHECK ("weight" BETWEEN 0 AND 1);
-- A missing part has no numbers and no say.
ALTER TABLE "model_environment" ADD CONSTRAINT "model_environment_missing" CHECK ("margin" IS NOT NULL OR ("sd" IS NULL AND "weight" = 0));

ALTER TABLE "model_poll_averages" ADD CONSTRAINT "model_poll_averages_points" CHECK ("margin" BETWEEN -100 AND 100 AND "sd" BETWEEN 0 AND 100);
ALTER TABLE "model_poll_averages" ADD CONSTRAINT "model_poll_averages_counts" CHECK ("polls" >= 0 AND "pollsters" >= 0);
ALTER TABLE "model_poll_averages" ADD CONSTRAINT "model_poll_averages_missing" CHECK (
  CASE WHEN "status" IN ('AVERAGE', 'TOO_FEW') THEN "margin" IS NOT NULL ELSE "margin" IS NULL AND "sd" IS NULL END
);

ALTER TABLE "model_forecast" ADD CONSTRAINT "model_forecast_points" CHECK ("mean" BETWEEN -100 AND 100 AND "low" BETWEEN -100 AND 100 AND "high" BETWEEN -100 AND 100 AND "low" <= "high");
ALTER TABLE "model_forecast" ADD CONSTRAINT "model_forecast_probability" CHECK ("win_probability_d" BETWEEN 0 AND 1);
ALTER TABLE "model_forecast" ADD CONSTRAINT "model_forecast_missing" CHECK (
  CASE WHEN "status" = 'FORECAST' THEN num_nulls("mean", "low", "high", "win_probability_d") = 0
       ELSE num_nonnulls("mean", "low", "high", "win_probability_d") = 0 AND "reason" IS NOT NULL END
);

ALTER TABLE "model_forecast_totals" ADD CONSTRAINT "model_forecast_totals_probabilities" CHECK (
  "win_probability_d" BETWEEN 0 AND 1 AND "win_probability_r" BETWEEN 0 AND 1 AND "tie_probability" BETWEEN 0 AND 1
  AND abs("win_probability_d" + "win_probability_r" - 1) < 0.000001
);

ALTER TABLE "model_nominee_effects" ADD CONSTRAINT "model_nominee_effects_points" CHECK ("effect" BETWEEN -100 AND 100 AND "home_state_effect" BETWEEN -100 AND 100 AND "sd" BETWEEN 0 AND 100);
ALTER TABLE "model_nominee_effects" ADD CONSTRAINT "model_nominee_effects_counts" CHECK ("polls" >= 0 AND "pollsters" >= 0);

ALTER TABLE "model_backtests" ADD CONSTRAINT "model_backtests_n_positive" CHECK ("n" > 0);
ALTER TABLE "model_backtests" ADD CONSTRAINT "model_backtests_rival" CHECK (("rival" IS NULL) = ("rival_value" IS NULL));

-- A published run is frozen (R9). Publishing it sets `published_at` and nothing else.
CREATE FUNCTION "model_run_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."published_at" IS NOT NULL THEN
    RAISE EXCEPTION 'Model run % is published, so it can not be changed', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW."published_at" IS NOT NULL AND to_jsonb(NEW) - 'published_at' <> to_jsonb(OLD) - 'published_at' THEN
    RAISE EXCEPTION 'Publishing model run % can change nothing else', OLD."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION "model_rows_frozen"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run_ids TEXT[] := CASE TG_OP WHEN 'INSERT' THEN ARRAY[NEW."run_id"] WHEN 'DELETE' THEN ARRAY[OLD."run_id"] ELSE ARRAY[OLD."run_id", NEW."run_id"] END;
BEGIN
  -- The lock makes a publish wait for this transaction, so no row slips in beside it.
  PERFORM 1 FROM "model_runs" WHERE "id" = ANY (run_ids) FOR SHARE;
  IF EXISTS (SELECT 1 FROM "model_runs" WHERE "id" = ANY (run_ids) AND "published_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'Model run % is published, so its rows in % can not be changed', run_ids[1], TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;

-- A run is published after it has finished, never as it is added.
CREATE FUNCTION "model_run_starts_unpublished"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."published_at" IS NOT NULL THEN
    RAISE EXCEPTION 'Model run % can not start out published', NEW."id" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- TRUNCATE skips the triggers for each row.
CREATE FUNCTION "model_tables_keep_published"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "model_runs" WHERE "published_at" IS NOT NULL) THEN
    RAISE EXCEPTION '% holds published model runs, so it can not be emptied', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "model_runs_start_unpublished" BEFORE INSERT ON "model_runs" FOR EACH ROW EXECUTE FUNCTION "model_run_starts_unpublished"();
CREATE TRIGGER "model_runs_frozen" BEFORE UPDATE OR DELETE ON "model_runs" FOR EACH ROW EXECUTE FUNCTION "model_run_frozen"();
CREATE TRIGGER "model_lean_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "model_lean" FOR EACH ROW EXECUTE FUNCTION "model_rows_frozen"();
CREATE TRIGGER "model_environment_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "model_environment" FOR EACH ROW EXECUTE FUNCTION "model_rows_frozen"();
CREATE TRIGGER "model_poll_averages_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "model_poll_averages" FOR EACH ROW EXECUTE FUNCTION "model_rows_frozen"();
CREATE TRIGGER "model_forecast_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "model_forecast" FOR EACH ROW EXECUTE FUNCTION "model_rows_frozen"();
CREATE TRIGGER "model_forecast_totals_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "model_forecast_totals" FOR EACH ROW EXECUTE FUNCTION "model_rows_frozen"();
CREATE TRIGGER "model_nominee_effects_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "model_nominee_effects" FOR EACH ROW EXECUTE FUNCTION "model_rows_frozen"();
CREATE TRIGGER "model_backtests_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "model_backtests" FOR EACH ROW EXECUTE FUNCTION "model_rows_frozen"();
CREATE TRIGGER "model_runs_not_emptied" BEFORE TRUNCATE ON "model_runs" FOR EACH STATEMENT EXECUTE FUNCTION "model_tables_keep_published"();
CREATE TRIGGER "model_lean_not_emptied" BEFORE TRUNCATE ON "model_lean" FOR EACH STATEMENT EXECUTE FUNCTION "model_tables_keep_published"();
CREATE TRIGGER "model_environment_not_emptied" BEFORE TRUNCATE ON "model_environment" FOR EACH STATEMENT EXECUTE FUNCTION "model_tables_keep_published"();
CREATE TRIGGER "model_poll_averages_not_emptied" BEFORE TRUNCATE ON "model_poll_averages" FOR EACH STATEMENT EXECUTE FUNCTION "model_tables_keep_published"();
CREATE TRIGGER "model_forecast_not_emptied" BEFORE TRUNCATE ON "model_forecast" FOR EACH STATEMENT EXECUTE FUNCTION "model_tables_keep_published"();
CREATE TRIGGER "model_forecast_totals_not_emptied" BEFORE TRUNCATE ON "model_forecast_totals" FOR EACH STATEMENT EXECUTE FUNCTION "model_tables_keep_published"();
CREATE TRIGGER "model_nominee_effects_not_emptied" BEFORE TRUNCATE ON "model_nominee_effects" FOR EACH STATEMENT EXECUTE FUNCTION "model_tables_keep_published"();
CREATE TRIGGER "model_backtests_not_emptied" BEFORE TRUNCATE ON "model_backtests" FOR EACH STATEMENT EXECUTE FUNCTION "model_tables_keep_published"();

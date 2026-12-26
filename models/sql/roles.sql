-- The two roles the Python models use (Phase_dev.md 9.1). The database's owner runs this once on the main database and
-- once on the polls database, after the migrations, and again after a migration adds a table named below:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f models/sql/roles.sql
--
-- No password is here, and neither role can sign in until it has one. Set each in psql, which doesn't echo it:
--
--   \password models_reader
--   ALTER ROLE models_reader LOGIN;
--   \password models_writer
--   ALTER ROLE models_writer LOGIN;
--
-- models_reader  reads the tables the models take as input, and the models' own. Not accounts, sessions or donors.
-- models_writer  adds rows to the model_* tables and finishes or publishes a run. It can't delete, change the schema,
--                or touch any other table. A trigger keeps a published run as it is, whoever asks.
BEGIN;

DO $$
DECLARE
  role_name TEXT;
  table_name TEXT;
  inputs CONSTANT TEXT[] := ARRAY[
    -- results
    'historical_results', 'election_events', 'contests', 'candidacies', 'people', 'parties', 'data_sources',
    'geography_units', 'reporting_units', 'result_snapshots', 'candidate_votes', 'contest_metrics',
    'certification_events', 'ranked_choice_rounds',
    -- the economy and the presidential field
    'indicator_series', 'indicator_observations', 'presidential_candidates',
    -- the polls database
    'polls', 'poll_answers'
  ];
  outputs CONSTANT TEXT[] := ARRAY[
    'model_runs', 'model_lean', 'model_environment', 'model_poll_averages', 'model_forecast', 'model_forecast_totals',
    'model_nominee_effects', 'model_backtests'
  ];
BEGIN
  FOREACH role_name IN ARRAY ARRAY['models_reader', 'models_writer'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE', role_name);
    END IF;
    -- Start from nothing, so a right taken off the lists above is taken away here too.
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', role_name);
    EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', role_name);
  END LOOP;

  -- Each database has only some of these.
  FOREACH table_name IN ARRAY inputs || outputs LOOP
    IF to_regclass('public.' || table_name) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON public.%I TO models_reader', table_name);
    END IF;
  END LOOP;
  FOREACH table_name IN ARRAY outputs LOOP
    IF to_regclass('public.' || table_name) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, INSERT ON public.%I TO models_writer', table_name);
    END IF;
  END LOOP;
  IF to_regclass('public.model_runs') IS NOT NULL THEN
    -- What a run learns as it goes. Its version, seed and commit are set once, when it starts.
    GRANT UPDATE (status, input_hash, input_dates, artifacts, error_summary, completed_at, published_at)
      ON public.model_runs TO models_writer;
    GRANT USAGE ON SEQUENCE public.model_poll_averages_id_seq, public.model_backtests_id_seq TO models_writer;
  END IF;
END $$;

ALTER ROLE models_reader SET default_transaction_read_only = on;

COMMIT;

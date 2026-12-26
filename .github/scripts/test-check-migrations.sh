#!/usr/bin/env bash
# Checks what check-migrations.sh stops, in a throwaway repository: .github/scripts/test-check-migrations.sh
set -euo pipefail

check="$(cd "$(dirname "$0")" && pwd)/check-migrations.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
repo="$work/repo"
failed=0

git init -q "$repo"
cd "$repo"
git config user.email ci@example.com
git config user.name ci
git config commit.gpgsign false
mkdir -p backend/prisma/migrations/20260101000000_first backend/prisma/migrations/20260102000000_new
echo 'CREATE TABLE "votes" ("id" TEXT);' > backend/prisma/migrations/20260101000000_first/migration.sql
git add .
git commit -qm base
base="$(git rev-parse HEAD)"

expect() {
  # expect <stops|passes> <migration.sql>
  local result=passes
  printf '%s\n' "$2" > backend/prisma/migrations/20260102000000_new/migration.sql
  git add .
  git commit -qm new
  GITHUB_ACTIONS='' "$check" "$base" > "$work/output.txt" 2>&1 || result=stops
  git reset -q --hard "$base"
  mkdir -p backend/prisma/migrations/20260102000000_new
  if [[ "$result" == "$1" ]]; then
    echo "ok    $1: ${2//$'\n'/ }"
  else
    echo "FAIL  expected '$1', got '$result': ${2//$'\n'/ }"
    sed 's/^/      /' "$work/output.txt"
    failed=1
  fi
}

expect stops 'DROP TABLE "votes";'
expect stops 'ALTER TABLE "votes" DROP COLUMN "note";'
expect stops 'ALTER TABLE "votes" DROP "note";'
expect stops 'alter table votes drop constraint votes_key, drop note;'
expect stops $'ALTER TABLE "votes"\n  DROP\n  "note";'
expect stops 'DELETE FROM votes;'
expect stops 'TRUNCATE votes;'
expect stops $'TRUNCATE\n  ONLY votes;'
expect stops 'TRUNCATE TABLE votes;'
expect stops 'TRUNCATE "on";'
expect stops 'TRUNCATE orders;'
expect stops 'UPDATE votes SET n = 0;'
expect stops $'UPDATE\n  "votes"\nSET "n" = 0;'
expect stops 'UPDATE ONLY votes AS v SET n = 0;'
expect stops 'WITH x AS (SELECT 1) UPDATE votes SET n = 0;'
expect stops $'SELECT \'a -- b\'; UPDATE votes SET n = 0;'
expect stops 'ALTER TABLE votes ALTER COLUMN n TYPE smallint;'
expect stops 'ALTER TABLE "votes" ALTER "n" SET DATA TYPE DATE;'

expect stops 'MERGE INTO votes USING fresh ON votes.id = fresh.id WHEN MATCHED THEN UPDATE SET n = fresh.n;'
expect stops 'MERGE INTO votes USING fresh ON votes.id = fresh.id WHEN NOT MATCHED BY SOURCE THEN DELETE;'
expect stops 'UPDATE "my old votes" SET n = 0;'
expect stops 'ALTER TABLE "a;b" DROP note;'
expect stops $'SELECT E\'it\\\'s -- \'; DELETE FROM votes;'
expect stops $'SELECT "odd\'name"; DELETE FROM votes; -- it\'s'
expect stops $'SELECT "a -- b"; DELETE FROM votes;'
expect stops $'SELECT "a /* b"; DELETE FROM votes; SELECT "c */ d";'
expect stops $'DO $$ BEGIN DELETE FROM votes; END $$;'
expect stops $'DO $$ BEGIN TRUNCATE votes; END $$;'
expect stops 'CREATE TRIGGER t BEFORE TRUNCATE ON votes FOR EACH STATEMENT EXECUTE FUNCTION f(); TRUNCATE votes;'
expect stops $'SELECT $t$ it\'s -- $t$; DELETE FROM votes;'

expect passes 'CREATE TABLE "more" ("id" TEXT, "type" TEXT);'
expect passes $'-- DROP TABLE votes; it\'s only a note\n/* UPDATE votes\n   SET n = 0; */\nSELECT 1;'
expect passes $'/* one /* DROP TABLE votes; */ DELETE FROM votes; */ SELECT 1;'
expect passes 'ALTER TABLE a ADD CONSTRAINT c FOREIGN KEY (b) REFERENCES b (id) ON DELETE SET NULL ON UPDATE CASCADE;'
expect passes 'ALTER TABLE a ADD CONSTRAINT c FOREIGN KEY (b) REFERENCES b (id) ON UPDATE SET NULL ON DELETE SET NULL;'
expect passes 'INSERT INTO votes (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET n = 1;'
expect passes 'CREATE TRIGGER t BEFORE INSERT OR UPDATE OF n ON votes FOR EACH ROW EXECUTE FUNCTION f();'
expect passes 'CREATE TRIGGER t BEFORE TRUNCATE ON "votes" FOR EACH STATEMENT EXECUTE FUNCTION f();'
expect passes 'CREATE TRIGGER t AFTER TRUNCATE OR INSERT ON votes FOR EACH STATEMENT EXECUTE FUNCTION f();'
expect passes 'ALTER TABLE votes DROP CONSTRAINT "votes_key";'
expect passes 'ALTER TABLE votes ALTER COLUMN n DROP DEFAULT, ALTER COLUMN n DROP NOT NULL, ALTER COLUMN n SET DEFAULT 1;'
expect passes $'ALTER TYPE "Kind" ADD VALUE \'NEW\';'

expect stops $'-- data-change-approved: ok\nDELETE FROM votes;'
expect passes $'-- data-change-approved: the table is empty; nightly backup covers it\nDELETE FROM votes;'

if [[ "$failed" -ne 0 ]]; then exit 1; fi
echo "The migration check stops what it should."

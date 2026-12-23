#!/usr/bin/env bash
# Logical backup of one database, proven by a restore before it is kept (PLAN.md 5.5, issue #190).
#
#  1. Opens a read-only transaction on the source and exports its snapshot.
#  2. Counts every table's rows inside that transaction, then runs pg_dump on the same snapshot,
#     so the counts describe exactly what the dump holds, even while the results ingestor writes.
#  3. Restores the dump into a throwaway Postgres inside this container and counts again.
#  4. Uploads the dump (encrypted first, when a key is set), the counts and a manifest to the bucket only if
#     every table matches.
#
# Exits non-zero on any failure; nothing is uploaded unless the restore check passed.
#
# Required:  DATABASE_URL (the main database, or the polls database with its own BACKUP_PREFIX)
# Upload:    BUCKET, ACCESS_KEY_ID, SECRET_ACCESS_KEY, ENDPOINT, REGION (Railway bucket variables)
# Optional:  BACKUP_PREFIX (default "db-backups/main"), BACKUP_SKIP_UPLOAD=true (local test runs)
#            BACKUP_AGE_RECIPIENT: an age public key. The dump is encrypted to it before it leaves the container.
#            BACKUP_KEEP_DAYS: delete backups older than this many days (at least 7), except the first of each month,
#            which BACKUP_KEEP_MONTHS (default 12) keeps longer. Nothing is ever deleted unless this is set.
#            BACKUP_HEARTBEAT_URL: fetched after a finished upload, so an outside monitor can alert when it stops.
set -Eeuo pipefail

log() { printf '[db-backup] %s\n' "$*"; }
fail() { log "FAILED: $*"; exit 1; }
trap 'fail "line $LINENO: $BASH_COMMAND"' ERR

: "${DATABASE_URL:?DATABASE_URL is required}"
PREFIX="${BACKUP_PREFIX:-db-backups/main}"
SKIP_UPLOAD="${BACKUP_SKIP_UPLOAD:-false}"
if [[ "$SKIP_UPLOAD" != "true" ]]; then
  for name in BUCKET ACCESS_KEY_ID SECRET_ACCESS_KEY ENDPOINT; do
    [[ -n "${!name:-}" ]] || fail "$name is not set (set BACKUP_SKIP_UPLOAD=true for a local test run)"
  done
  # Plain http would send the dump in the clear. An S3 emulator on this machine is the one exception.
  [[ "$ENDPOINT" =~ ^(https://|http://(localhost|127\.0\.0\.1)(:|/|$)) ]] || fail "ENDPOINT must start with https://"
fi
KEEP_DAYS="${BACKUP_KEEP_DAYS:-}"
KEEP_MONTHS="${BACKUP_KEEP_MONTHS:-12}"
if [[ -n "$KEEP_DAYS" ]]; then
  [[ "$KEEP_DAYS" =~ ^[1-9][0-9]{0,3}$ && "$KEEP_DAYS" -ge 7 ]] || fail "BACKUP_KEEP_DAYS must be a number of days, 7 or more"
  [[ "$KEEP_MONTHS" =~ ^[0-9]{1,3}$ ]] || fail "BACKUP_KEEP_MONTHS must be a number of months"
fi
RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
if [[ -n "$RECIPIENT" ]]; then
  # Find a mistyped key now, not after the dump.
  age --encrypt --recipient "$RECIPIENT" < /dev/null > /dev/null || fail "BACKUP_AGE_RECIPIENT is not an age public key"
fi

# Command lines can be read by every process on the machine, so psql and pg_dump get the URL without its password
# and take the password from PGPASSWORD. A URL in another form is passed on as it is.
SOURCE_URL="$DATABASE_URL"
if [[ "$DATABASE_URL" =~ ^(postgres(ql)?://[^:/@?]*):([^@/]*)@(.*)$ ]]; then
  SOURCE_URL="${BASH_REMATCH[1]}@${BASH_REMATCH[4]}"
  # Undo the URL's %XX encoding.
  encoded="${BASH_REMATCH[3]//\\/\\\\}"
  printf -v PGPASSWORD '%b' "${encoded//%/\\x}"
  export PGPASSWORD
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORK="$(mktemp -d /tmp/db-backup.XXXXXX)"
SCRATCH="$WORK/scratch"
DUMP="$WORK/main.dump"
SRC_COUNTS="$WORK/source-counts.tsv"
RESTORED_COUNTS="$WORK/restored-counts.tsv"
trap 'rm -rf "$WORK"' EXIT

# Host and database only, never the password.
SOURCE_DESC="$(psql "$SOURCE_URL" -XAtq -c "select coalesce(inet_server_addr()::text, 'socket') || ' / ' || current_database() || ' / ' || version()")"
log "source: $SOURCE_DESC"

COUNT_SQL="select table_name || E'\t' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name;"

# Election-night tables: what the backup must hold (times in UTC; Nov 3 6 PM ET to Nov 4 6 AM ET).
SUMMARY_SQL="select 'result_snapshots' || E'\t' || count(*) || E'\t' || count(*) filter (where received_at between '2026-11-03 23:00Z' and '2026-11-04 11:00Z') || E'\t' || coalesce(min(received_at)::text, '-') || E'\t' || coalesce(max(received_at)::text, '-') from result_snapshots
union all select 'race_calls' || E'\t' || count(*) || E'\t' || count(*) filter (where first_seen_at between '2026-11-03 23:00Z' and '2026-11-04 11:00Z') || E'\t' || coalesce(min(first_seen_at)::text, '-') || E'\t' || coalesce(max(first_seen_at)::text, '-') from race_calls
union all select 'candidate_votes' || E'\t' || count(*) || E'\t' || count(*) filter (where created_at between '2026-11-03 23:00Z' and '2026-11-04 11:00Z') || E'\t' || coalesce(min(created_at)::text, '-') || E'\t' || coalesce(max(created_at)::text, '-') from candidate_votes
union all select 'market_snapshots' || E'\t' || count(*) || E'\t' || count(*) filter (where captured_hour between '2026-11-03 23:00Z' and '2026-11-04 11:00Z') || E'\t' || coalesce(min(captured_hour)::text, '-') || E'\t' || coalesce(max(captured_hour)::text, '-') from market_snapshots;"

# --- 1 and 2: snapshot, counts and dump -------------------------------------------------------
coproc SRC { psql "$SOURCE_URL" -XAtq -v ON_ERROR_STOP=1 2>&1; }
send() { printf '%s\n' "$1" >&"${SRC[1]}"; }
# Reads the session's output up to the next marker line.
read_until_marker() {
  local line
  while IFS= read -r -t 600 line <&"${SRC[0]}"; do
    [[ "$line" == "__END__" ]] && return 0
    printf '%s\n' "$line"
  done
  return 1
}
send "begin isolation level repeatable read read only;"
send "select pg_export_snapshot();"
send "select '__END__';"
# Read into files: bash does not hand a coprocess's pipes to a $( ) subshell.
read_until_marker > "$WORK/snapshot.txt" || fail "no answer when exporting the snapshot"
SNAPSHOT="$(tail -n 1 "$WORK/snapshot.txt")"
[[ "$SNAPSHOT" =~ ^[0-9A-F-]+$ ]] || fail "could not export a snapshot (got: $SNAPSHOT)"
log "snapshot $SNAPSHOT exported at $(date -u +%FT%TZ)"

send "$COUNT_SQL"; send "select '__END__';"
read_until_marker > "$SRC_COUNTS" || fail "row counts did not finish"
grep -q $'\t' "$SRC_COUNTS" || fail "row counts returned nothing: $(head -c 300 "$SRC_COUNTS")"
log "counted $(wc -l < "$SRC_COUNTS") tables"

# Only the main database has the election-night tables. The polls database is backed up without the summary.
: > "$WORK/summary.tsv"
if [[ "$(grep -cE $'^(result_snapshots|race_calls|candidate_votes|market_snapshots)\t' "$SRC_COUNTS" || true)" == "4" ]]; then
  send "$SUMMARY_SQL"; send "select '__END__';"
  read_until_marker > "$WORK/summary.tsv" || fail "election-night summary did not finish"
fi

log "pg_dump starting"
pg_dump "$SOURCE_URL" --snapshot="$SNAPSHOT" --format=custom --compress=6 --no-owner --no-privileges --file="$DUMP"
send "commit;"; send "\\q"; wait "$SRC_PID" 2>/dev/null || true
DUMP_BYTES="$(stat -c %s "$DUMP")"
DUMP_SHA="$(sha256sum "$DUMP" | cut -d' ' -f1)"
log "dump written: $DUMP_BYTES bytes, sha256 $DUMP_SHA"

# --- 3: restore into a throwaway Postgres and count again ---------------------------------------
mkdir -p "$SCRATCH"
RUN_AS=()
if [[ "$(id -u)" == "0" ]]; then chown -R postgres:postgres "$WORK"; RUN_AS=(runuser -u postgres --); fi
"${RUN_AS[@]}" initdb -D "$SCRATCH/data" -U postgres --auth=trust >/dev/null
"${RUN_AS[@]}" pg_ctl -D "$SCRATCH/data" -o "-c listen_addresses='' -k $SCRATCH -c fsync=off" -w -l "$SCRATCH/pg.log" start >/dev/null
stop_scratch() { "${RUN_AS[@]}" pg_ctl -D "$SCRATCH/data" -m fast -w stop >/dev/null 2>&1 || true; }
trap 'stop_scratch; rm -rf "$WORK"' EXIT
LOCAL=(-h "$SCRATCH" -U postgres)
createdb "${LOCAL[@]}" restore_check
pg_restore "${LOCAL[@]}" -d restore_check --no-owner --no-privileges --exit-on-error "$DUMP"
psql "${LOCAL[@]}" -d restore_check -XAtq -v ON_ERROR_STOP=1 -c "$COUNT_SQL" > "$RESTORED_COUNTS"

if ! diff -u "$SRC_COUNTS" "$RESTORED_COUNTS" > "$WORK/counts.diff"; then
  cat "$WORK/counts.diff"
  fail "restored row counts differ from the source; nothing uploaded"
fi
TOTAL_ROWS="$(awk -F'\t' '{s += $2} END {print s + 0}' "$SRC_COUNTS")"
log "restore check passed: $(wc -l < "$SRC_COUNTS") tables, $TOTAL_ROWS rows, every count matches"
if [[ -s "$WORK/summary.tsv" ]]; then
  log "election-night tables (table, rows, rows Nov 3 6PM-Nov 4 6AM ET, first, last):"
  sed 's/^/[db-backup]   /' "$WORK/summary.tsv"
fi
log "per-table counts:"
sed 's/^/[db-backup]   /' "$SRC_COUNTS"

# --- 4: encrypt and upload ---------------------------------------------------------------------------------
# What is kept: the dump itself, or its encrypted copy. The manifest's size and SHA-256 are always the dump's own.
KEPT="$DUMP"
if [[ -n "$RECIPIENT" ]]; then
  KEPT="$DUMP.age"
  age --encrypt --recipient "$RECIPIENT" --output "$KEPT" "$DUMP"
  log "dump encrypted"
else
  log "WARNING: BACKUP_AGE_RECIPIENT is not set, so the dump is kept unencrypted"
fi
KEPT_NAME="$(basename "$KEPT")"
KEPT_BYTES="$(stat -c %s "$KEPT")"

cat > "$WORK/manifest.json" <<JSON
{
  "created_at": "$STAMP",
  "snapshot": "$SNAPSHOT",
  "source": "$(printf '%s' "$SOURCE_DESC" | sed 's/"/\\"/g')",
  "pg_dump": "$(pg_dump --version)",
  "format": "custom (pg_restore --no-owner --no-privileges -d <db> main.dump)",
  "file": "$KEPT_NAME",
  "dump_bytes": $DUMP_BYTES,
  "dump_sha256": "$DUMP_SHA",
  "tables": $(wc -l < "$SRC_COUNTS"),
  "rows": $TOTAL_ROWS,
  "restore_check": "passed"
}
JSON

if [[ "$SKIP_UPLOAD" == "true" ]]; then
  log "BACKUP_SKIP_UPLOAD=true: not uploading"
  if [[ -n "${BACKUP_KEEP_DIR:-}" ]]; then cp "$KEPT" "$SRC_COUNTS" "$WORK/manifest.json" "$BACKUP_KEEP_DIR"/; log "kept copies in $BACKUP_KEEP_DIR"; fi
  log "done"; exit 0
fi

export AWS_ACCESS_KEY_ID="$ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$SECRET_ACCESS_KEY" AWS_DEFAULT_REGION="${REGION:-auto}"
# In the work folder, so it does not depend on the user having a home folder it can write to.
export AWS_CONFIG_FILE="$WORK/aws-config"
aws configure set default.s3.addressing_style "${BACKUP_S3_ADDRESSING:-virtual}"
DEST="s3://$BUCKET/$PREFIX/$STAMP"
for file in "$KEPT" "$SRC_COUNTS" "$WORK/manifest.json"; do
  aws --endpoint-url "$ENDPOINT" s3 cp --only-show-errors "$file" "$DEST/$(basename "$file")"
done
REMOTE_BYTES="$(aws --endpoint-url "$ENDPOINT" s3api head-object --bucket "$BUCKET" --key "$PREFIX/$STAMP/$KEPT_NAME" --query ContentLength --output text)"
[[ "$REMOTE_BYTES" == "$KEPT_BYTES" ]] || fail "uploaded size $REMOTE_BYTES does not match $KEPT_BYTES"
log "uploaded to $PREFIX/$STAMP/ ($KEPT_NAME, source-counts.tsv, manifest.json); size checked"

# --- 5: retention, only when asked for ---------------------------------------------------------
# Runs after the new backup is checked, so a failing job never deletes anything. Only folders named like a backup,
# directly under this job's own prefix, can go.
delete_expired() {
  local expired name
  aws --endpoint-url "$ENDPOINT" s3api list-objects-v2 --bucket "$BUCKET" --prefix "$PREFIX/" --delimiter / \
    --query 'CommonPrefixes[].Prefix' --output text > "$WORK/folders.txt" || return 1
  expired="$(tr '\t' '\n' < "$WORK/folders.txt" | sed -e "s|^$PREFIX/||" -e 's|/$||' \
    | "$(dirname "$0")/expired-backups" "$(date -u -d "-$KEEP_DAYS days" +%Y%m%dT%H%M%SZ)" "$(date -u -d "-$KEEP_MONTHS months" +%Y%m%dT%H%M%SZ)")" || return 1
  for name in $expired; do
    aws --endpoint-url "$ENDPOINT" s3 rm --recursive --only-show-errors "s3://$BUCKET/$PREFIX/$name/" || return 1
    log "deleted expired backup $PREFIX/$name/"
  done
}
if [[ -n "$KEEP_DAYS" ]]; then
  if delete_expired; then log "retention: $KEEP_DAYS days, then the first of each month for $KEEP_MONTHS months"
  else log "WARNING: expired backups were not all deleted; the new backup is safe"; fi
fi

# The monitor alerts when this call does not come, which covers a failed run, a run that never started and a deleted
# service alike. The backup is already safe here, so a monitor that is down does not fail the job.
if [[ -n "${BACKUP_HEARTBEAT_URL:-}" ]]; then
  if curl -fsS --max-time 20 --retry 3 -o /dev/null "$BACKUP_HEARTBEAT_URL" 2> /dev/null; then log "monitor told"
  else log "WARNING: the monitor at BACKUP_HEARTBEAT_URL did not answer"; fi
fi
log "done"

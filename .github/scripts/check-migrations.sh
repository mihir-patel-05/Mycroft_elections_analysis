#!/usr/bin/env bash
# Guards the Prisma migration history in a pull request.
#
#   check-migrations.sh [<base commit>]      (default: HEAD^1, the base branch tip of a PR merge commit)
#
# Railway runs `prisma migrate deploy` before every deploy, against databases that have already
# applied the migrations on the base branch. So a pull request may only add migrations:
#
#   1. An existing migration is never edited, renamed or deleted. Prisma stores each one's checksum;
#      an edit makes the next deploy fail, or leaves production different from a fresh database.
#   2. A new migration sorts after every existing one. Otherwise a fresh database applies it earlier
#      than production did.
#   3. A new migration folder holds a non-empty migration.sql.
#
# A statement that destroys data is reported as a warning for the reviewer; it does not fail.
set -euo pipefail
# Migration names are compared as plain bytes, as Prisma sorts them.
export LC_ALL=C

cd "$(git rev-parse --show-toplevel)"
base="${1:-HEAD^1}"
failed=0

problem() {
  failed=1
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::error::$1"; else echo "ERROR: $1"; fi
}
warn() {
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::warning file=$2::$1"; else echo "WARNING: $2: $1"; fi
}

for dir in backend/prisma/migrations backend/prisma/polls/migrations; do
  # 1. Nothing but additions. --no-renames reports a rename as a delete and an add.
  changed="$(git diff --no-renames --name-status "$base" HEAD -- "$dir" | grep -v '^A' || true)"
  if [[ -n "$changed" ]]; then
    problem "$dir: existing migrations were changed. Add a new migration instead of editing or removing one:"
    printf '%s\n' "$changed"
  fi

  added="$(git diff --no-renames --diff-filter=A --name-only "$base" HEAD -- "$dir" | awk -F/ -v depth="$(awk -F/ '{print NF}' <<< "$dir")" 'NF > depth + 1 {print $(depth + 1)}' | sort -u)"
  [[ -n "$added" ]] || continue

  # The newest migration on the base branch.
  latest="$(git ls-tree -d --name-only "$base" "$dir/" | sed 's|.*/||' | sort | tail -n 1)"

  while IFS= read -r name; do
    # A folder that already existed on the base only gained a file; rule 1 covers its other changes.
    git cat-file -e "$base:$dir/$name" 2> /dev/null && { problem "$dir/$name: files were added to an existing migration"; continue; }

    # 2. Ordering.
    if [[ -n "$latest" && ! "$name" > "$latest" ]]; then
      problem "$dir/$name sorts before the newest existing migration ($latest). Give it a later timestamp."
    fi

    # 3. Shape.
    sql="$dir/$name/migration.sql"
    if [[ ! -s "$sql" ]]; then
      problem "$dir/$name has no migration.sql, or it is empty"
      continue
    fi

    # Statements that destroy data. Comment lines are ignored.
    destructive="$(grep -inE '(DROP[[:space:]]+(TABLE|COLUMN|SCHEMA|TYPE)|TRUNCATE[[:space:]]|DELETE[[:space:]]+FROM)' "$sql" | grep -vE '^[0-9]+:[[:space:]]*--' || true)"
    if [[ -n "$destructive" ]]; then
      warn "This migration removes data or structure. Confirm it cannot touch the locked 2026 record (docs/plans/lock-2026-record.md) and that a backup exists." "$sql"
      printf '%s\n' "$destructive" | sed 's/^/    /'
    fi
    echo "New migration: $dir/$name"
  done <<< "$added"
done

if [[ "$failed" -ne 0 ]]; then
  echo
  echo "Migration history checks failed."
  exit 1
fi
echo "Migration history checks passed."

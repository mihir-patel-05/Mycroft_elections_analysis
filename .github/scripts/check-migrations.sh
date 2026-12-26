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
# A new migration that removes or rewrites data fails, unless its author says in the file itself that this is meant:
#
#   -- data-change-approved: <why it is safe, and which backup covers it>
#
# A reason shorter than 20 characters, such as "ok", does not count. The line is part of the diff, so whoever reviews the pull request approves the reason too. A statement that loosens
# rules or rights (constraints, triggers, grants, roles) is a warning.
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

# Drops the comments, then prints each statement on one line with single spaces. Quoted text is matched first and kept
# whole, in each of the ways Postgres quotes: E'it\'s', 'text', "name" and $$body$$. So a "--" inside it is not taken for
# a comment. A semicolon inside it becomes a space, because it does not end the statement. Comments can hold comments.
one_statement_per_line() {
  perl -0777 -pe '
    s{
      (?<quoted> \b[eE]\x27(?:[^\x27\\]|\\.|\x27\x27)*\x27 | \x27(?:[^\x27]|\x27\x27)*\x27 | "(?:[^"]|"")*" | (?<tag>\$\w*\$).*?\k<tag> )
      | --[^\n]*
      | (?<comment> /\* (?: (?!/\*|\*/). | (?&comment) )* \*/ )
    }{ my $kept = $+{quoted} // " "; $kept =~ tr/;/ / if $kept !~ /^\$/; $kept }gsex;
    s/\s+/ /g;
    s/ ?; ?/;\n/g;
  '
}

# Prints the statements that can lose stored values.
#   - ALTER TABLE ... DROP is a column unless it names something else: the word COLUMN is optional.
#   - UPDATE <table> SET counts anywhere, after a WITH too, but not in ON UPDATE, FOR UPDATE or DO UPDATE SET.
#   - MERGE can update and delete.
#   - TRUNCATE before ON or OR is not the statement but its name, in a trigger (BEFORE TRUNCATE ON votes) or a grant.
#     Both words are reserved, so no table to empty can be called that without quotes.
#   - A column given a new type is rewritten, and a smaller type can round or cut its values.
removes_or_rewrites_data() {
  perl -ne '
    print if /\bDROP (?:TABLE|COLUMN|SCHEMA|TYPE|VIEW|MATERIALIZED)\b/i
      || /\bTRUNCATE (?!(?:ON|OR) )/i
      || /\bDELETE FROM\b/i
      || /\bMERGE INTO\b/i
      || /\bALTER TABLE\b.*\bDROP\b(?! ?(?:CONSTRAINT|DEFAULT|NOT NULL|IDENTITY|EXPRESSION)\b)/i
      || /(?<!\bON )(?<!\bFOR )(?<!\bDO )\bUPDATE (?:(?:"[^"]*"|\S)+ ){1,4}SET\b/i
      || /\bALTER (?:COLUMN )?(?:"[^"]+"|\S+) (?:SET DATA )?TYPE\b/i;
  '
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

    statements="$(one_statement_per_line < "$sql")"
    destructive="$(removes_or_rewrites_data <<< "$statements")"
    if [[ -n "$destructive" ]]; then
      if grep -qE '^--[[:space:]]*data-change-approved:[[:space:]]*[^[:space:]].{19,}' "$sql"; then
        warn "This migration removes or rewrites data, and says why. Check the reason, that it cannot touch the locked 2026 record (docs/plans/lock-2026-record.md) and that a backup exists." "$sql"
      else
        problem "$sql removes or rewrites data. Confirm it cannot touch the locked 2026 record (docs/plans/lock-2026-record.md) and that a backup exists, then add a line to it, with a reason of at least 20 characters: -- data-change-approved: <reason>"
      fi
      printf '%s\n' "$destructive" | sed 's/^/    /'
    fi
    loosened="$(grep -iE '(DROP (CONSTRAINT|TRIGGER|FUNCTION|POLICY|ROLE)|DISABLE (TRIGGER|ROW)|(GRANT|REVOKE) |(ALTER|CREATE) (ROLE|USER))' <<< "$statements" || true)"
    if [[ -n "$loosened" ]]; then
      warn "This migration changes a constraint, a trigger or a right. Check that it is meant." "$sql"
      printf '%s\n' "$loosened" | sed 's/^/    /'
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

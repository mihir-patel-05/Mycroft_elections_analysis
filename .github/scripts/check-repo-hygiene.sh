#!/usr/bin/env bash
# Checks on the tracked files themselves, whatever they contain. Run from anywhere in the repository:
#
#   .github/scripts/check-repo-hygiene.sh
#
# Every problem is listed before the script exits non-zero.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
failed=0

problem() {
  failed=1
  # Shown as an annotation on the pull request when run by GitHub Actions.
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::error::$1"; else echo "ERROR: $1"; fi
}

# 1. Merge conflict markers left in a file. `=======` alone is a Markdown heading underline, so only
#    the opening and closing markers count.
if markers="$(git grep -nIE '^(<<<<<<<|>>>>>>>)( |$)')"; then
  problem "Merge conflict markers are committed:"
  printf '%s\n' "$markers"
fi

# 2. Paths that differ only in letter case. Linux keeps both; macOS and Windows keep one, silently.
collisions="$(git ls-files | tr '[:upper:]' '[:lower:]' | sort | uniq -d)"
if [[ -n "$collisions" ]]; then
  problem "Paths that differ only in letter case (one overwrites the other on macOS and Windows):"
  printf '%s\n' "$collisions"
fi

# 3. Files that must never be committed: real environment files, private keys, database dumps, build output.
#    .gitignore names the same files, so a plain `git add .` leaves them out in the first place.
forbidden="$(git ls-files | grep -iE '(^|/)(\.env([._-][^/]*)?|\.envrc(\.[^/]*)?|[^/]*\.(env|ppk|jks|keystore|kdbx|pem|p12|pfx|key|dump|dump\.(age|gz)|sql\.gz)|[^/]*(dump|backup)[^/]*\.sql|id_(rsa|ed25519|ecdsa)[^/]*|\.DS_Store)$|(^|/)(node_modules|dist)/' | grep -vE '(^|/)\.env\.example$' || true)"
if [[ -n "$forbidden" ]]; then
  problem "Environment files, private keys, database dumps or build output are committed (only .env.example may be):"
  printf '%s\n' "$forbidden"
fi

# 4. Large files. The largest file the app needs is the 1.7 MB district map; anything over 5 MB is
#    almost certainly a raw download (see backend/data/medsl in .gitignore) and bloats every clone.
limit=$((5 * 1024 * 1024))
large="$(git ls-tree -r -l HEAD | awk -F'\t' -v limit="$limit" '{ split($1, meta, " "); if (meta[4] + 0 > limit) print meta[4], $2 }')"
if [[ -n "$large" ]]; then
  problem "Files over 5 MB are committed (size in bytes, path):"
  printf '%s\n' "$large"
fi

# 5. Every package that CI installs with `npm ci` needs its lockfile committed beside it.
while IFS= read -r manifest; do
  lock="$(dirname "$manifest")/package-lock.json"
  git ls-files --error-unmatch "$lock" > /dev/null 2>&1 || problem "$manifest has no committed package-lock.json"
done < <(git ls-files | grep -E '(^|/)package\.json$')

if [[ "$failed" -ne 0 ]]; then
  echo
  echo "Repository hygiene checks failed."
  exit 1
fi
echo "Repository hygiene checks passed."

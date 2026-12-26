#!/usr/bin/env bash
# Works out which parts of the repository a pull request touches, so CI can skip jobs that
# cannot be affected (a PLAN.md edit does not need three Docker builds).
#
#   changed-areas.sh <event name>
#
# Writes one `name=true|false` line per area to $GITHUB_OUTPUT (or stdout), plus `images`, a JSON
# list of the Docker images to build.
#
# Only pull requests are filtered. A pull request's checkout is GitHub's merge commit, whose first
# parent is the tip of the base branch, so `HEAD^1..HEAD` is exactly what merging would change.
# Anything else (a push to the branch, the merge queue, a manual run) checks everything, and so
# does a change to the workflow or its scripts.
set -euo pipefail

event="${1:-}"
out="${GITHUB_OUTPUT:-/dev/stdout}"
areas=(backend web admin e2e backup audit models)

emit() {
  printf '%s=%s\n' "$1" "$2" >> "$out"
}

everything() {
  echo "Checking everything: $1"
  for area in "${areas[@]}"; do emit "$area" true; done
  emit images '["backend","CODE","admin-dashboard","models"]'
  exit 0
}

[[ "$event" == "pull_request" ]] || everything "the event is '$event', not a pull request"
git rev-parse --verify --quiet 'HEAD^2' > /dev/null || everything "HEAD is not a merge commit"

files="$(git diff --name-only 'HEAD^1' HEAD)"
echo "Files this pull request changes:"
printf '%s\n' "$files" | sed 's/^/  /'

touches() {
  printf '%s\n' "$files" | grep -Eq "$1"
}

if touches '^\.github/(workflows/ci\.yml|scripts/)'; then
  everything "the workflow or its scripts changed"
fi

backend=false; web=false; admin=false; e2e=false; backup=false; audit=false; models=false
# The backend's tests read the shapes the models write to.
touches '^(backend/|models/contracts/)' && backend=true
touches '^CODE/' && web=true
touches '^admin-dashboard/' && admin=true
touches '^(backend|CODE|e2e)/' && e2e=true
# The backup tool dumps and restores the schema the migrations build.
touches '^(ops/db-backup/|backend/prisma/)' && backup=true
touches '(^|/)package(-lock)?\.json$' && audit=true
# The models' tests read the past results, the tables and shapes the backend owns, and a few of its formulas and files.
touches '^(models/|CODE/public/data/past-results/|CODE/src/features/(simulator/|whitehall/seats2028\.ts$)|backend/prisma/|backend/src/features/(forecast/|history/|election-results/(final-status|read-model)\.ts$)|backend/src/services/polls/|backend/src/scripts/import-past-results\.ts$)' && models=true

images=()
[[ "$backend" == true ]] && images+=('"backend"')
[[ "$web" == true ]] && images+=('"CODE"')
[[ "$admin" == true ]] && images+=('"admin-dashboard"')
# docker-compose.yml builds the three that serve the site.
touches '^docker-compose\.yml$' && images=('"backend"' '"CODE"' '"admin-dashboard"')
touches '^models/' && images+=('"models"')

emit backend "$backend"
emit web "$web"
emit admin "$admin"
emit e2e "$e2e"
emit backup "$backup"
emit audit "$audit"
emit models "$models"
emit images "[$(IFS=,; echo "${images[*]:-}")]"

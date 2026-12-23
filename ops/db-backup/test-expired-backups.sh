#!/usr/bin/env bash
# Checks the retention rule without a bucket: ops/db-backup/test-expired-backups.sh
set -euo pipefail
rule="$(dirname "$0")/expired-backups.sh"
failed=0

is() {
  # is <description> <expected> <actual>
  if [[ "$2" == "$3" ]]; then echo "ok    $1"; else echo "FAIL  $1"; printf '  expected: %s\n  got:      %s\n' "$2" "$3"; failed=1; fi
}

# One backup a day at 08:30 on the 1st to the 30th of October, November and December.
days() { for month in 10 11 12; do for day in $(seq -w 1 30); do echo "2026${month}${day}T083000Z"; done; done; }

is "everything since the daily cutoff and the first of each month is kept" \
  "$(days | grep -E '^2026(10|11)' | grep -vE '^2026(10|11)01')" \
  "$(days | "$rule" 20261201T000000Z 20260101T000000Z)"
is "a month's first backup goes once it is past the monthly cutoff" \
  "20261001T083000Z" \
  "$(days | "$rule" 20261201T000000Z 20261101T000000Z | head -n 1)"
is "the first backup made in a month counts, whatever its day" \
  "20260312T083000Z" \
  "$(printf '%s\n' 20260309T083000Z 20260312T083000Z 2026120{1,2,3,4,5,6,7}T083000Z | "$rule" 20261201T000000Z 20260101T000000Z)"
is "the seven newest are kept even when every cutoff has passed" \
  "20261223T083000Z" \
  "$(days | "$rule" 29990101T000000Z 29990101T000000Z | tail -n 1)"
is "seven backups or fewer are never touched" "" "$(days | head -n 7 | "$rule" 29990101T000000Z 29990101T000000Z)"
is "other names in the folder are never printed" "" \
  "$({ days | tail -n 7; echo keep-me; echo ''; echo '20200101T000000Z/..'; echo '..'; } | "$rule" 29990101T000000Z 29990101T000000Z)"
is "an empty bucket is fine" "" "$("$rule" 29990101T000000Z 29990101T000000Z < /dev/null)"
if "$rule" "" "" < /dev/null 2> /dev/null || "$rule" 30 12 < /dev/null 2> /dev/null; then is "a wrong cutoff is refused" refused accepted; else is "a wrong cutoff is refused" refused refused; fi

[[ "$failed" -eq 0 ]] || exit 1
echo "Retention rule checks passed."

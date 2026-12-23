#!/usr/bin/env bash
# Decides which backups the retention rule lets go. It only prints names; backup.sh deletes them.
#
#   expired-backups.sh <daily cutoff> <monthly cutoff> < names
#
# Names and cutoffs are the UTC times backup.sh names its folders with (20261223T083000Z), so text order is time order.
# Kept: everything since the daily cutoff, the first backup of each month since the monthly cutoff, and always the
# seven newest, whatever the cutoffs say. A name in any other form is never printed.
set -euo pipefail
export LC_ALL=C

stamp='^[0-9]{8}T[0-9]{6}Z$'
daily="${1:?usage: expired-backups.sh <daily cutoff> <monthly cutoff>}"
monthly="${2:?usage: expired-backups.sh <daily cutoff> <monthly cutoff>}"
[[ "$daily" =~ $stamp && "$monthly" =~ $stamp ]] || { echo "a cutoff is not a time such as 20261223T083000Z" >&2; exit 1; }

{ grep -E "$stamp" || true; } | sort -u | awk -v daily="$daily" -v monthly="$monthly" '
  { name[NR] = $0 }
  END {
    for (i = 1; i <= NR - 7; i++) {
      month = substr(name[i], 1, 6)
      first = (month != previous)
      previous = month
      if (name[i] >= daily) continue
      if (first && name[i] >= monthly) continue
      print name[i]
    }
  }'

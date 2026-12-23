#!/usr/bin/env bash
# Checks which addresses the admin image starts with (admin-dashboard/15-check-api-address.sh).
set -euo pipefail

check="$(dirname "$0")/../../admin-dashboard/15-check-api-address.sh"
failed=0

expect() {
  # expect <starts|stops> <address>
  local result=stops
  if VITE_API_URL="$2" sh "$check" 2> /dev/null; then result=starts; fi
  if [[ "$result" == "$1" ]]; then echo "ok    $1: '$2'"; else echo "FAIL  expected '$1', got '$result': '$2'"; failed=1; fi
}

for address in https://api.example.com https://api.example.com/ api.up.railway.app http://localhost:3001 http://127.0.0.1:3001; do
  expect starts "$address"
done
for address in '' 'https://api.example.com other.example' ' https://api.example.com' $'https://api.example.com\nother.example' $'https://api.example.com\n' $'api.example.com\tother' \
  "https://api.example.com;" 'https://api.example.com/path' 'http://api.example.com' '*'; do
  expect stops "$address"
done
exit "$failed"

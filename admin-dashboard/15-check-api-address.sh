#!/bin/sh
# The nginx image runs this at start, before it fills in nginx.conf. A failure stops the container.
#
# nginx.conf puts VITE_API_URL in the content policy, so it must be one plain address: https://host, or the bare
# host that Railway gives. http is only for an API on this machine.
#
# nginx gets the value exactly as it is set, so a space or a line break anywhere in it is refused, not removed.
set -eu
address="${VITE_API_URL:-}"
case "$address" in *[[:space:]]*) address="" ;; esac
if printf '%s\n' "$address" | grep -Eqi '^((https://)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?|(http://)?(localhost|127\.0\.0\.1))(:[0-9]{1,5})?/*$'; then
  exit 0
fi
echo "VITE_API_URL must be the API's address, for example https://api.example.com, with no path or spaces. nginx will not start." >&2
exit 1

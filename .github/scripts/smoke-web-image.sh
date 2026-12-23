#!/usr/bin/env bash
# Starts a built web image (CODE or admin-dashboard) and checks that nginx serves the app the way
# Railway will run it.
#
#   smoke-web-image.sh <image> <public|admin>
#
# Railway sets PORT at run time and the image's nginx config is a template that reads it, so the
# container is started on a port other than the default 80.
set -euo pipefail

image="${1:?usage: smoke-web-image.sh <image> <public|admin>}"
kind="${2:?usage: smoke-web-image.sh <image> <public|admin>}"
port=8088
name="web-smoke-$$"
base="http://127.0.0.1:$port"
failed=0

cleanup() {
  docker rm -f "$name" > /dev/null 2>&1 || true
}
trap cleanup EXIT

docker run -d --name "$name" -e PORT="$port" -p "$port:$port" "$image" > /dev/null

for _ in $(seq 1 30); do
  [[ "$(curl -s -o /dev/null -w '%{http_code}' "$base/" || true)" == "200" ]] && break
  sleep 1
done

check() {
  # check <description> <command...>: the command's exit status decides.
  local description="$1"
  shift
  if "$@"; then
    echo "ok    $description"
  else
    echo "FAIL  $description"
    failed=1
  fi
}

status() { curl -s -o /dev/null -w '%{http_code}' "$base$1"; }
header() { curl -s -D - -o /dev/null "$base$1" | tr -d '\r' | awk -F': ' -v name="$2" 'tolower($1) == tolower(name) {print substr($0, length($1) + 3)}' | tail -n 1; }
is() { [[ "$1" == "$2" ]]; }
has() { [[ "$1" == *"$2"* ]]; }

page="$(curl -s "$base/")"
check "/ answers 200 on the port Railway gives it" is "$(status /)" 200
check "/ is the app page (has the #root element)" has "$page" '<div id="root">'

# A deep link must load the app, which then routes in the browser.
check "a deep link falls back to the app page" is "$(status /a/deep/link)" 200
check "the deep link serves the same page" has "$(curl -s "$base/a/deep/link")" '<div id="root">'

# The page's own script must be served as JavaScript, not as the fallback page.
script="$(printf '%s' "$page" | grep -oE 'src="/assets/[^"]+\.js"' | head -n 1 | sed -E 's/src="([^"]+)"/\1/')"
check "the page names a script under /assets" test -n "$script"
if [[ -n "$script" ]]; then
  check "$script answers 200" is "$(status "$script")" 200
  check "$script is served as JavaScript" has "$(header "$script" content-type)" javascript
fi

for path in / /a/deep/link; do
  check "$path sets X-Content-Type-Options" is "$(header "$path" x-content-type-options)" nosniff
  check "$path sets X-Frame-Options" is "$(header "$path" x-frame-options)" DENY
  check "$path tells browsers to use https" has "$(header "$path" strict-transport-security)" "max-age="
  check "$path forbids framing in its Content-Security-Policy" has "$(header "$path" content-security-policy)" "frame-ancestors 'none'"
done
check "nginx does not advertise its version" test "$(header / server)" = nginx

check "/healthz answers the health check" is "$(curl -s "$base/healthz")" ok

if [[ "$kind" == "public" ]]; then
  # The full policy only reports for now (CODE/nginx.conf).
  report_only="$(header / content-security-policy-report-only)"
  check "the full content policy is sent in report-only form" has "$report_only" "object-src 'none'"
  check "the content policy names the API the image was built with" has "$report_only" "connect-src 'self' http"
  check "unused browser features are switched off" has "$(header / permissions-policy)" "camera=()"
  # Anything stricter breaks the Google sign-in pop-up.
  check "the opener policy lets the sign-in pop-up answer" is "$(header / cross-origin-opener-policy)" same-origin-allow-popups
  # CODE/nginx.conf: hashed assets are cached for a year, the page is revalidated, a missing asset
  # is 404 (never the fallback page, which a browser would try to run as a script), and text is gzipped.
  if [[ -n "$script" ]]; then
    check "hashed assets are cached for a year" has "$(header "$script" cache-control)" "max-age=31536000"
    check "scripts are gzipped" is "$(curl -s -H 'Accept-Encoding: gzip' -D - -o /dev/null "$base$script" | tr -d '\r' | awk -F': ' 'tolower($1) == "content-encoding" {print $2}')" gzip
    check "an asset still carries the security headers" is "$(header "$script" x-content-type-options)" nosniff
  fi
  check "a missing asset is 404, not the app page" is "$(status /assets/no-such-file.js)" 404
  check "the page itself is not cached" has "$(header /index.html cache-control)" no-cache
  # Folders in the build are app paths too, never a redirect to the container's own address.
  for path in /data /geo /assets; do
    check "$path loads the app" is "$(status "$path")" 200
  done
  # Map and data files the screens fetch at run time.
  check "the district map file is served" is "$(status /geo/cd119.topo.json)" 200
fi

if [[ "$failed" -ne 0 ]]; then
  echo
  echo "Container log:"
  docker logs "$name" 2>&1 | tail -n 40
  exit 1
fi
echo "Web image smoke test passed."

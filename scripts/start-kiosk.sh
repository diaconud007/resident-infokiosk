#!/usr/bin/env bash
set -euo pipefail

DISPLAY_URL="${DISPLAY_URL:-http://127.0.0.1:8080/display}"
BROWSER_BIN="${BROWSER_BIN:-chromium}"

exec "$BROWSER_BIN" \
  --kiosk \
  --no-first-run \
  --disable-infobars \
  --disable-session-crashed-bubble \
  --autoplay-policy=no-user-gesture-required \
  "$DISPLAY_URL"

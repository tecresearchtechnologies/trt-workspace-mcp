#!/usr/bin/env bash
set -euo pipefail
url="${1:-http://127.0.0.1:8787/healthz}"
for attempt in $(seq 1 30); do
  if curl --fail --silent --show-error --max-time 2 "$url" >/dev/null; then
    exit 0
  fi
  sleep 2
done
echo "Health check failed: $url" >&2
exit 1

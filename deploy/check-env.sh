#!/usr/bin/env bash
set -euo pipefail
env_file="${1:-/etc/trt-workspace-mcp.env}"
if [[ ! -r "$env_file" ]]; then
  echo "Missing or unreadable configuration file: $env_file" >&2
  exit 1
fi

value_for() {
  local key="$1"
  awk -F= -v key="$key" '$1 == key { value = substr($0, index($0, "=") + 1) } END { print value }' "$env_file"
}

missing=0
for key in TRT_TRANSPORT TRT_HTTP_HOST TRT_HTTP_PORT TRT_WORKSPACE_ROOTS TRT_GIT_ROOTS TRT_MAX_FILE_BYTES; do
  if [[ -z "$(value_for "$key")" ]]; then
    echo "Missing required environment key: $key" >&2
    missing=1
  fi
done

if [[ "$(value_for TRT_TRANSPORT)" == "http" ]]; then
  token="$(value_for TRT_HTTP_BEARER_TOKEN)"
  if [[ "${#token}" -lt 32 || "$token" == *REPLACE* ]]; then
    echo "TRT_HTTP_BEARER_TOKEN must be a non-placeholder value of at least 32 characters." >&2
    missing=1
  fi
fi
exit "$missing"

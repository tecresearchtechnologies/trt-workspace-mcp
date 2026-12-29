#!/usr/bin/env bash
set -euo pipefail
env_file="${1:-${TRT_DOCKER_ENV_FILE:-${HOME:?HOME must be set}/.local/share/trt-workspace-mcp/.env}}"
if [[ ! -r "$env_file" ]]; then
  echo "Missing or unreadable configuration file: $env_file" >&2
  exit 1
fi

value_for() {
  local key="$1"
  awk -F= -v key="$key" '$1 == key { value = substr($0, index($0, "=") + 1) } END { print value }' "$env_file"
}

missing=0
token="$(value_for TRT_HTTP_BEARER_TOKEN)"
if [[ "${#token}" -lt 32 || "$token" == *REPLACE* || "$token" == \"* || "$token" == *\" ]]; then
  echo "TRT_HTTP_BEARER_TOKEN must be an unquoted, non-placeholder value of at least 32 characters." >&2
  missing=1
fi
exit "$missing"

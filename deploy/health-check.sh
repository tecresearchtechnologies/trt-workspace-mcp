#!/usr/bin/env bash
set -euo pipefail

container_id="${1:?container ID required}"
base_url="${2:-http://127.0.0.1:8787}"
env_file="${3:-${TRT_DOCKER_ENV_FILE:-${HOME:?HOME must be set}/.local/share/trt-workspace-mcp/.env}}"
base_url="${base_url%/}"

if [[ ! -r "$env_file" ]]; then
  echo "Health check cannot read the configured application environment file." >&2
  exit 1
fi
token="$(awk -F= '$1 == "TRT_HTTP_BEARER_TOKEN" { value = substr($0, index($0, "=") + 1) } END { print value }' "$env_file")"
if [[ "${#token}" -lt 32 || "$token" == *REPLACE* || "$token" == \"* || "$token" == *\" ]]; then
  echo "Health check requires a valid bearer token in the application environment file." >&2
  exit 1
fi

for attempt in $(seq 1 40); do
  state="$(docker inspect --format '{{.State.Health.Status}}' "$container_id" 2>/dev/null || true)"
  if [[ "$state" == "healthy" ]] && curl --fail --silent --show-error --max-time 5 "$base_url/healthz" >/dev/null; then
    request='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"trt-deploy-health-check","version":"1"}}}'
    response="$(curl --fail --silent --show-error --max-time 10 \
      -H "Authorization: Bearer $token" \
      -H "Content-Type: application/json" \
      -H "Accept: application/json, text/event-stream" \
      --data "$request" "$base_url/mcp")" || response=""
    if [[ "$response" == *'"serverInfo"'* && "$response" == *'"trt-workspace-mcp"'* ]]; then
      exit 0
    fi
  fi
  sleep 2
done

echo "Docker health or authenticated MCP HTTP verification failed." >&2
exit 1

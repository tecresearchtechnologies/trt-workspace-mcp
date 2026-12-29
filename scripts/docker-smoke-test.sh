#!/usr/bin/env bash
set -euo pipefail

image="${1:?Docker image reference required}"
name="trt-mcp-smoke-${GITHUB_RUN_ID:-$$}"
workspace="$(mktemp -d)"
token="docker-smoke-token-0123456789abcdef0123456789"
mkdir -p "$workspace"
printf 'read-only smoke test\n' > "$workspace/sample.txt"
chmod 0755 "$workspace"
container=""
cleanup() {
  [[ -z "$container" ]] || docker rm -f "$container" >/dev/null 2>&1 || true
  rm -rf -- "$workspace"
}
trap cleanup EXIT

docker run --detach --init --name "$name" \
  --publish 127.0.0.1::8787 \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
  --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=bind,source=$workspace,target=/workspaces,readonly" \
  --env TRT_TRANSPORT=http \
  --env TRT_HTTP_HOST=0.0.0.0 \
  --env TRT_ALLOW_NON_LOOPBACK_BIND=true \
  --env TRT_HTTP_PORT=8787 \
  --env TRT_HTTP_BEARER_TOKEN="$token" \
  --env TRT_WORKSPACE_ROOTS=/workspaces \
  --env TRT_GIT_ROOTS=/workspaces \
  --env TRT_ENABLE_WORKSPACE_WRITES=false \
  --env TRT_ENABLE_GIT_MUTATIONS=false \
  --env TRT_ENABLE_GIT_PUSH=false \
  --env TRT_ENABLE_GITHUB_WRITES=false \
  "$image" >/dev/null
container="$name"

for _ in $(seq 1 40); do
  health="$(docker inspect --format '{{.State.Health.Status}}' "$container" 2>/dev/null || true)"
  [[ "$health" == healthy ]] && break
  [[ "$health" != unhealthy ]] || { docker logs "$container" >&2; exit 1; }
  sleep 2
done
[[ "$(docker inspect --format '{{.State.Health.Status}}' "$container")" == healthy ]] || {
  docker logs "$container" >&2
  echo "Container health check did not pass." >&2
  exit 1
}
[[ "$(docker exec "$container" node -p 'process.getuid()')" == 10001 ]] || { echo "Container did not run as the expected non-root UID." >&2; exit 1; }

port="$(docker port "$container" 8787/tcp | awk -F: '{print $NF}')"
BASE_URL="http://127.0.0.1:$port" TOKEN="$token" node --input-type=module <<'NODE'
const base = process.env.BASE_URL;
const token = process.env.TOKEN;
const health = await fetch(`${base}/healthz`);
if (!health.ok) throw new Error("health endpoint failed");
const body = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "docker-smoke", version: "1" } },
});
const denied = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body });
if (denied.status !== 401) throw new Error("unauthenticated MCP request was not denied");
const accepted = await fetch(`${base}/mcp`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
  body,
});
if (!accepted.ok) throw new Error("authenticated MCP initialize failed");
const result = await accepted.json();
if (result.result?.serverInfo?.name !== "trt-workspace-mcp") throw new Error("MCP server identity was not returned");
NODE

image_env="$(docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$image")"
if [[ "$image_env" == *"$token"* ]]; then
  echo "Runtime bearer secret was found in image configuration." >&2
  exit 1
fi

set +e
missing_config="$(docker run --rm --read-only --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
  --env TRT_TRANSPORT=http --env TRT_HTTP_HOST=0.0.0.0 --env TRT_ALLOW_NON_LOOPBACK_BIND=true \
  "$image" 2>&1)"
missing_status=$?
set -e
if [[ "$missing_status" -eq 0 || "$missing_config" == *"$token"* ]]; then
  echo "Missing HTTP bearer configuration did not fail safely." >&2
  exit 1
fi

echo "Docker smoke test passed: non-root, healthy, authenticated MCP, fail-closed startup, and no image token."

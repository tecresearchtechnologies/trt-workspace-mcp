#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this bootstrap script with sudo/root." >&2
  exit 1
fi

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl nginx docker.io docker-compose-v2 openssl python3
systemctl enable --now docker
docker compose version >/dev/null

app_root="$(realpath -m -- "${TRT_DOCKER_ROOT:-${HOME:?HOME must be set}/.local/share/trt-workspace-mcp}")"
workspace_root="$(realpath -m -- "${TRT_WORKSPACE_HOST_PATH:-$app_root/workspaces}")"
[[ "$app_root" != "/" && "$workspace_root" != "/" ]] || { echo "Application and workspace directories must not be filesystem root." >&2; exit 1; }
install -d -o root -g root -m 0750 "$app_root" "$app_root/releases" "$app_root/state"
install -d -o root -g root -m 0700 "$app_root/state/env-backups" "$app_root/state/nginx-backups"
install -d -o root -g root -m 0755 "$workspace_root"

install -d -o root -g root -m 0755 /usr/local/lib/trt-workspace-mcp
install -o root -g root -m 0644 deploy/docker-deploy-lib.sh /usr/local/lib/trt-workspace-mcp/docker-deploy-lib.sh
install -o root -g root -m 0755 deploy/merge-env-file.py /usr/local/lib/trt-workspace-mcp/merge-env-file.py
install -o root -g root -m 0750 deploy/deploy-docker.sh /usr/local/sbin/trt-workspace-mcp-deploy-docker
install -o root -g root -m 0750 deploy/rollback-docker.sh /usr/local/sbin/trt-workspace-mcp-rollback-docker
install -o root -g root -m 0750 deploy/health-check.sh /usr/local/sbin/trt-workspace-mcp-health
install -o root -g root -m 0750 deploy/check-env.sh /usr/local/sbin/trt-workspace-mcp-env-check

environment_file="$app_root/.env"
if [[ ! -e "$environment_file" ]]; then
  install -o root -g root -m 0600 deploy/trt-workspace-mcp.env.example "$environment_file"
  echo "Review $environment_file and configure a unique bearer token before deployment." >&2
fi
[[ -f "$environment_file" && ! -L "$environment_file" ]] || { echo "Application environment path must be a regular file." >&2; exit 1; }
chmod 0600 "$environment_file"
nginx -t

echo "Docker bootstrap complete. Workspace directory: $workspace_root"
echo "Configure DNS and a valid TLS certificate manually before running a deployment."

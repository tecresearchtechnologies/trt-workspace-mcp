#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this script with sudo/root." >&2
  exit 1
fi

if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  echo "Install a supported Node.js LTS (22 or later) before running bootstrap." >&2
  exit 1
fi

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl nginx
getent group trt-mcp >/dev/null || groupadd --system trt-mcp
id -u trt-mcp >/dev/null 2>&1 || useradd --system --gid trt-mcp --home-dir /var/lib/trt-workspace-mcp --create-home --shell /usr/sbin/nologin trt-mcp
install -d -o root -g trt-mcp -m 0750 /opt/trt-workspace-mcp/releases
install -d -o trt-mcp -g trt-mcp -m 0750 /var/lib/trt-workspace-mcp /srv/trt-workspaces
install -o root -g root -m 0644 deploy/trt-workspace-mcp.service /etc/systemd/system/trt-workspace-mcp.service
install -o root -g root -m 0750 deploy/trt-workspace-mcp-deploy /usr/local/sbin/trt-workspace-mcp-deploy
install -o root -g root -m 0750 deploy/health-check.sh /usr/local/sbin/trt-workspace-mcp-health
install -o root -g root -m 0750 deploy/rollback.sh /usr/local/sbin/trt-workspace-mcp-rollback
install -o root -g root -m 0644 deploy/rollback-lib.sh /usr/local/lib/trt-workspace-mcp-rollback-lib
install -o root -g root -m 0750 deploy/check-env.sh /usr/local/sbin/trt-workspace-mcp-env-check

if [[ ! -e /etc/trt-workspace-mcp.env ]]; then
  install -o root -g trt-mcp -m 0640 deploy/trt-workspace-mcp.env.example /etc/trt-workspace-mcp.env
  echo "Review /etc/trt-workspace-mcp.env and set a unique bearer token before starting the service." >&2
fi

systemctl daemon-reload
echo "Bootstrap complete. Configure the environment and Nginx TLS site before enabling the service."

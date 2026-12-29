#!/usr/bin/env bash
set -euo pipefail
[[ "${EUID}" -eq 0 ]] || { echo "Must run as root." >&2; exit 1; }
source /usr/local/lib/trt-workspace-mcp-rollback-lib
trt_rollback /opt/trt-workspace-mcp trt-workspace-mcp.service /usr/local/sbin/trt-workspace-mcp-health

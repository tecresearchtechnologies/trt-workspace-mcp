# Ubuntu deployment

This deployment is Docker-free. Nothing in this guide was run against a real VPS during development.

## One-time host setup

1. Provision an Ubuntu VPS separately and configure its firewall, DNS, and TLS certificate through your normal change process.
2. Install Node.js 22 or later at `/usr/bin/node` and npm.
3. Copy this repository to the host or a trusted staging directory and run `sudo ./deploy/bootstrap-ubuntu.sh` from the repository root.
4. Set a random bearer token and any GitHub token in `/etc/trt-workspace-mcp.env`; permissions are set to root:`trt-mcp` mode `0640`. Keep workspace/GitHub writes disabled unless needed.
5. Install `deploy/nginx-trt-workspace-mcp.conf` as an Nginx site after replacing the example domain and certificate paths. Validate with `nginx -t`, then enable HTTPS. The app binds only to loopback.
6. Configure a narrowly scoped sudo rule for the deployment account, limited to `/usr/local/sbin/trt-workspace-mcp-deploy` and the required release arguments. Do not grant general-purpose sudo.
7. Enable the service after environment and proxy setup: `sudo systemctl enable --now trt-workspace-mcp.service`; verify `/healthz`.

The bootstrap installs the systemd service and helper scripts, creates the dedicated unprivileged user/directories, and installs Nginx. It does not configure DNS, firewall rules, certificates, or enable public access. `ExecStartPre` validates required environment keys without editing the file; bootstrap never replaces an existing environment file.

## GitHub Actions setup

Create GitHub Environments named `vps-1`, `vps-2`, and `vps-3`. Configure required reviewers for each environment, especially production targets. For each environment, set:

- Secrets: `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_KNOWN_HOSTS` (verified host-key fingerprint/known-hosts entry).
- Variables: `VPS_PORT` (optional, defaults to 22), `HEALTH_URL` (public HTTPS `/healthz` URL).

The deploy account must accept the key and may only invoke the root-owned deployment helper through restricted sudo. The workflow is manually triggered from `main`, selects one target per run, builds a release named from commit SHA/run ID/attempt, and uploads only the artifact to that host. It checks SSH host identity, checks the service health after restart, automatically restores the prior `current` release on failure, and records the commit/release in the Actions summary. Existing releases are retained; no databases, volumes, or unrelated services are removed.

Manually roll back on the VPS with `sudo /usr/local/sbin/trt-workspace-mcp-rollback`. It swaps to the retained previous release and health-checks it, restoring the old current target if that check fails.

## Files

- `bootstrap-ubuntu.sh`: one-time host bootstrap.
- `trt-workspace-mcp.service`: locked-down systemd unit.
- `nginx-trt-workspace-mcp.conf`: TLS reverse-proxy example.
- `trt-workspace-mcp.env.example`: environment template.
- `trt-workspace-mcp-deploy`: immutable release install and automatic rollback.
- `health-check.sh`: bounded health probe.
- `rollback.sh`: explicit rollback helper.
- `.github/workflows/deploy-vps.yml`: manual multi-target workflow.

Do not paste real credentials into repository files or Actions logs. Do not run deployment against a real host without separate authorization and target-owner approval.

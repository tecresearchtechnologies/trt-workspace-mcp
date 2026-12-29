# Docker deployment helpers

The single-VPS workflow is `.github/workflows/deploy.yml`; it is manually triggered and uses one GitHub Environment named `production`. See [the deployment guide](../docs/DEPLOYMENT.md) for prerequisites, the exact GitHub Secrets checklist, Environment reviewer enforcement, deployment steps, and limitations. No helper in this directory was run against a production host.

## Files

- `bootstrap-ubuntu.sh`: installs Docker Engine/Compose, Nginx, and root-owned helper scripts. It does not deploy an image or alter DNS/firewall configuration.
- `deploy-docker.sh`: validates a GHCR SHA-256 digest, domain, staged input names, configuration, Docker/Compose, and existing DNS/TLS. It merges env keys while preserving unspecified values, keeps mode-0600 backups, validates Compose, pulls and starts the digest, validates authenticated MCP health, safely updates only the dedicated Nginx site, and rolls back on failure.
- `rollback-docker.sh`: restores the previously retained image, environment, and dedicated Nginx site, then verifies health. It restores the active deployment if rollback fails.
- `docker-deploy-lib.sh`: safe symlink activation and Nginx snapshot restoration.
- `merge-env-file.py`: atomic, mode-0600 environment merge; rejects unsupported or duplicate keys and preserves keys not explicitly supplied.
- `check-env.sh`: validates the required bearer token without printing it.
- `health-check.sh`: checks Docker health and an authenticated MCP initialization; it does not print the token.
- `nginx-trt-workspace-mcp.conf`: dedicated HTTPS/streaming reverse-proxy template.

All app paths use the root operator's home-based `.local/share/trt-workspace-mcp` default and can be changed with `TRT_DOCKER_ROOT`; the workspace host path is explicitly configured. Standard Ubuntu Nginx configuration/certificate locations remain platform-specific.

## Safe operation

Never run `docker compose down -v`. Deployment and rollback preserve host workspace directories, named/anonymous persistent data, previous image references, and environment backups. They do not prune images or remove unrelated Docker resources. The Compose file has no Docker socket mount and publishes only on loopback.

Deployment requires an existing DNS record and valid HTTPS certificate. If either is missing, deployment stops and reports the manual prerequisite; it will not configure DNS, request certificates, or change the firewall. Run only after the `production` Environment has actual required reviewers configured and verified. An environment name alone is not approval enforcement.

## Validation

From repository root:

```sh
bash -n deploy/bootstrap-ubuntu.sh deploy/deploy-docker.sh \
  deploy/rollback-docker.sh deploy/docker-deploy-lib.sh \
  deploy/check-env.sh deploy/health-check.sh
python3 -m py_compile deploy/merge-env-file.py
npm run validate:deploy
```

The deployment workflow additionally validates all application tests, npm audit, Docker image scanning, and runtime health before reporting a deployment. A Docker Engine/Compose CLI is needed for actual image-build/runtime validation.

# Multi-VPS deployment

The workflow `.github/workflows/deploy-vps.yml` supports `vps-1`, `vps-2`, and `vps-3`; one target is selected per manual run. Create GitHub Environments with those exact names and configure required reviewers for production. The workflow only deploys `main`.

In each Environment, store `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, and `VPS_KNOWN_HOSTS` as secrets. Put `VPS_PORT` and public `HEALTH_URL` in environment variables. Host fingerprints must be obtained and verified out-of-band. Use a dedicated deploy account with a restricted sudo rule to only the deployment helper.

Keep `/etc/trt-workspace-mcp.env`, workspace roots, GitHub tokens, TLS material, and host-specific configuration on each VPS. The release artifact contains compiled app files and package metadata only. Deployments use commit SHA/run ID/attempt release IDs, check health, report the result, and retain previous releases for rollback.

No databases, volumes, user files, or unrelated services are removed. A target's required reviewer approval must complete before deployment begins. Do not bypass GitHub Environment protection.

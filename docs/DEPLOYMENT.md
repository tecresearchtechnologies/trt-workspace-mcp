# Docker deployment to one VPS

This repository's only VPS deployment workflow is `.github/workflows/deploy.yml`. It has no push trigger, target selector, or matrix; run it manually from `main` for the one VPS configured in the repository's `production` Environment. To use another VPS, clone the repository and configure that clone's own secrets. This guide does not authorize or perform a deployment.

## Prerequisites to complete outside this repository

1. Provision one supported Ubuntu host. Install the project deployment helpers with `sudo ./deploy/bootstrap-ubuntu.sh` from a trusted checkout. Bootstrap installs Docker Engine/Compose, Nginx, Python, and root-owned helper scripts. It does not deploy the application.
2. Choose an explicit host workspace directory and set permissions so the container's non-root UID can read it. The Compose mount is read-only. Do not mount the host root, Docker socket, or unrelated data.
3. Configure DNS manually and provision a valid, unexpired TLS certificate for the application domain. The workflow stops if DNS or the certificate is missing; it does not configure DNS, firewall, or TLS.
4. Review Nginx and deployment sudo permissions. Deployment runs root-owned Docker/Nginx helpers through SSH; use a dedicated deploy account with narrowly scoped sudo where practical.
5. Create GitHub Environment `production` and configure **required reviewers** in its settings. The workflow queries the GitHub Environment API before deployment and fails closed when the Environment is missing, the API cannot verify it, or no required reviewers are configured. The deployment job also references `environment: production`, so GitHub's own approval gate applies.

The repository's GitHub Environment must be checked in Settings before use. Do not assume required reviewers are configured merely because the workflow contains an `environment` field. No branch protection, organization setting, or account setting is changed by this project.

## Exact GitHub Secrets checklist

Set these as **Secrets on the `production` Environment** (not repository-wide unless there is an explicit reason):

| Secret | Required | Contents |
|---|---|---|
| `VPS_HOST` | Yes | One VPS DNS name or IP |
| `VPS_USERNAME` | Yes | SSH account permitted to run the deployment helpers |
| `VPS_PORT` | Yes | SSH port, numeric 1-65535 |
| `VPS_SSH_PRIVATE_KEY` | Yes | Private key for the deployment account |
| `VPS_KNOWN_HOSTS` | Yes | Pinned `known_hosts` entry obtained and verified out-of-band; not a fingerprint alone |
| `APP_ENV_FILE` | Yes | Environment-file text with an unquoted, unique `TRT_HTTP_BEARER_TOKEN` of 32+ characters |
| `APP_DOMAIN` | Yes | Public DNS hostname covered by the host's valid TLS certificate |
| `GHCR_TOKEN` | Conditional | GitHub token with `read:packages` when the GHCR package is private. The token owner must match the workflow actor used as the GHCR login username. Omit for public package pulls. |

`APP_ENV_FILE` is written to a mode-0600 runner temporary file, transferred using pinned SSH, then merged on the host. Existing host values not present in the submitted file are preserved. Keys explicitly present in `APP_ENV_FILE` replace those values after the previous file is backed up; submit only intentional changes. The file is stored outside Git under the application directory and is not printed. The application bearer token is required on each workflow run so the workflow can validate it before transfer.

The image is built and pushed by the workflow's `GITHUB_TOKEN`; that token is not a deployment secret and is not written to Git. `GHCR_TOKEN` is only for pulling a private image on the VPS, and the workflow uses a temporary remote Docker config directory and removes its login file after deployment.

## Deployment sequence

1. Manually dispatch `.github/workflows/deploy.yml` against `main`. Pushes do not deploy.
2. In parallel, the workflow verifies that `production` has required reviewers and runs `npm ci`, typecheck, lint, tests, build, and `npm audit`.
3. It builds the Docker image tagged with the commit SHA, scans it for critical/high vulnerabilities, and stores that exact tested image as a short-lived workflow artifact. No image is published at this stage.
4. The `deploy` job waits for GitHub Environment approval. Only after approval does it publish the tested image to GHCR and capture its immutable manifest digest. Required reviewers must be configured in GitHub settings. The job then validates secrets, verifies the pinned SSH known-hosts entry, and checks Docker/Compose/helper/deployment-directory prerequisites.
5. It transfers the environment file, Compose file, and Nginx template over verified SSH. No host key scanning or disabled host verification is used.
6. On the VPS, the helper validates required configuration, preserves and backs up the existing environment, validates `docker compose config -q`, pulls the digest, and runs `docker compose up -d`. It preserves previous image references and all workspace data/volumes.
7. The helper waits for Docker health, authenticated local MCP initialization, DNS/TLS validity, then stages only the dedicated Nginx site, runs `nginx -t`, reloads Nginx, and verifies authenticated HTTPS MCP initialization. The workflow also checks the public HTTPS health endpoint.
8. Failed health or HTTPS verification triggers an automatic rollback to the previous image/environment/Nginx site where one exists. Persistent workspace data is never deleted. Deployment result and image digest are recorded in the Actions summary. The tested image artifact is retained for one day; if approval takes longer, rerun the workflow rather than using an expired artifact.

The workflow never runs `docker compose down -v`, removes unrelated containers, networks, or volumes, or changes DNS/firewall settings. A first deployment with no previous image can only stop the failed new service; it cannot restore an application image that does not exist.

## Manual deployment and rollback

The reviewed helper can be run on a prepared host by an authorized operator. It expects immutable GHCR digest and securely staged temporary inputs; it is not a substitute for Environment approval. To restore the last retained release after a successful deployment:

```sh
sudo /usr/local/sbin/trt-workspace-mcp-rollback-docker
```

Rollback validates saved image/environment/Nginx state and health-checks the restored service. It does not delete releases or workspace data. Keep independent backups of important workspaces; image rollback is not a data backup.

## Nginx configuration

The checked-in template at `deploy/nginx-trt-workspace-mcp.conf` proxies HTTPS to `127.0.0.1:8787`, forwards `Authorization`/`Origin`, disables streaming buffering, and sets long timeouts. The script only modifies its dedicated `trt-workspace-mcp.conf` site and refuses conflicting non-symlink entries. An existing valid certificate is required at the Ubuntu Let's Encrypt location; certificate provisioning is a manual prerequisite. Validate with `nginx -t` before reloading.

See [deploy/README.md](../deploy/README.md) for helper contracts and safe file retention.

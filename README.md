# TRT Workspace MCP

Developed by **Brijesh Nishad | Full Stack Engineer**.

TRT Workspace MCP is a TypeScript MCP server for confined filesystem, Git, and GitHub operations. npm, source checkout, and Docker use the same `dist/` implementation and policy checks. Local clients use MCP stdio; remote clients use bearer-authenticated Streamable HTTP. All mutation permissions are off by default.

## Installation choices

See [Installation](docs/INSTALLATION.md) for setup, updates, troubleshooting, and uninstall instructions for each method.

- **npm/npx:** available after a versioned package is published and verified. This repository has not been published to npm; do not assume `npx @trt-services/trt-workspace-mcp` can currently download it.
- **GitHub clone:** `git clone https://github.com/<repository-owner>/trt-workspace-mcp.git`, `npm ci`, `npm run setup`, `npm run build`, `npm start`. Docker is not required.
- **Docker:** use `docker run -i` for local stdio clients or Docker Compose for authenticated remote HTTP. Remote Compose publishes only on loopback.

Node.js 24+ and npm are required for npm/clone installation; Git is required for Git tools. The setup command asks for existing workspace directories, validates them, and writes a private `.env` with writes disabled by default. It does not grant access to the whole filesystem. Configure multiple roots as comma-separated absolute paths; paths containing commas are not supported.

## Client connection

For VS Code Copilot, use its current MCP configuration UI or native Copilot `mcp-config.json`; GitHub Copilot CLI uses `mcp-config.json` or trusted workspace `.mcp.json` with `mcpServers`. Current examples are in [Client configuration](docs/CLIENT-CONFIGURATION.md). A local stdio process only exposes directories authorized on the machine running that process.

ChatGPT custom MCP connections require a remotely reachable HTTPS Streamable HTTP endpoint and an eligible ChatGPT plan/workspace. A local stdio server is not available to ChatGPT's cloud service. The server currently supports a single bearer-authenticated principal; OAuth and multi-user identity are not implemented. See [Remote setup](docs/REMOTE-SETUP.md).

## Security and permissions

Filesystem and Git roots are explicit allowlists. Separate per-root write/mutation/push allowlists let multiple workspaces retain different permissions. Symlink escapes and path traversal are rejected. Git commands use argument arrays, run only in authorized repositories, and avoid staging files implicitly. The remote endpoint requires bearer authentication, validates provided origins, caps request size, and defaults to loopback binding. Docker further mounts workspaces read-only and runs as a non-root UID.

Mutating tools require both a server-side permission flag, a per-root allowlist where applicable, and an `approved: true` argument on that call. Do not enable permissions unless the client shows an effective user-confirmation prompt. See [Permissions](docs/PERMISSIONS.md) and [Security](SECURITY.md).

GitHub tools use the GitHub REST API and the optional `GITHUB_TOKEN`; no token is stored in source or logged. Use a fine-grained token with only the repositories and permissions required. The opt-in live integration test is read-only; write tests remain disabled.

## Remote deployment

The only VPS deployment workflow is `.github/workflows/deploy.yml`. It is manually triggered, targets one VPS from Secrets, uses the `production` GitHub Environment, builds and scans the commit-tagged container, deploys its digest, and rolls back on failed health checks. It refuses to proceed if the environment has no required reviewers. No VPS was accessed or deployed during implementation; GitHub Environment reviewers must still be configured and verified by an authorized repository administrator.

Read [Docker/VPS deployment](docs/DEPLOYMENT.md) and [deployment scripts](deploy/README.md) for the exact secret checklist, TLS/DNS requirements, and rollback procedure. The workflow does not change DNS, firewall, branch protection, or host Nginx unless a manually approved deployment is run.

## Development checks

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm audit
npm run validate:deploy
```

`trt-workspace-mcp` starts the server; `trt-workspace-mcp setup`, `doctor`, and `--help` provide configuration and diagnostics. `npm start` also launches the compatible stdio entry point; set `TRT_TRANSPORT=http` only for an authenticated remote server. `npm run dev` watches the TypeScript source. This project is not automatically listed in any marketplace.

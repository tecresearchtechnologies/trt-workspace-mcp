# Installation

Choose one of the three installation methods below. Each runs the same compiled TypeScript server and tool/policy implementation. Local npm and clone installs use stdio; Docker supports local stdio and authenticated remote Streamable HTTP.

## Requirements and workspace setup

- Node.js 24 or later with npm for npm and source installs.
- Git for Git operations.
- Docker Engine and Compose v2 only for Docker installs.

Each method must receive one or more existing workspace directories. Access does not default to the entire disk. Workspace and Git writes, Git push, and GitHub writes are disabled by default. Enabling a server-side flag is not a substitute for the tool's `approved: true` argument and an effective confirmation prompt in the client.

The interactive setup accepts comma-separated paths, checks that each is an existing directory, resolves symlinks, and writes a mode-0600 `.env` with writes disabled and all per-root write allowlists empty. It does not grant access to the whole filesystem. Paths containing commas are unsupported. Do not commit `.env`.

## Method 1: npm / npx

The package is **not yet verified as published to npm**. The manual release workflow must be authorized and completed before these registry commands will work.

After a version is published and verified:

```sh
npm install --global @trt-services/trt-workspace-mcp@VERSION
trt-workspace-mcp setup
trt-workspace-mcp doctor
trt-workspace-mcp start
```

Run setup with the selected project as the current directory. It asks for workspace paths, a permission profile, and transport. Then configure a client to run the installed `trt-workspace-mcp` executable with `TRT_TRANSPORT=stdio`; set `cwd` to the directory containing `.env`, or pass `TRT_CONFIG_FILE` with its absolute path. The server reads `.env` from its current directory without replacing variables supplied by the client.

For one-off execution, from the selected project directory:

```sh
npx --yes @trt-services/trt-workspace-mcp@VERSION setup
npx --yes trt-workspace-mcp@VERSION doctor
npx --yes trt-workspace-mcp@VERSION
```

Pin an exact reviewed version instead of using `latest`. The package setup command writes configuration in the current directory; it does not add npm dependencies to the workspace project.

**Update:** rerun `npm install --global @trt-services/trt-workspace-mcp@NEW_VERSION`, or pin the new exact version in the npx command. Review release notes before updating.

**Uninstall:** `npm uninstall --global @trt-services/trt-workspace-mcp`. Remove the MCP client entry and, if no longer needed, review and delete the generated `.env` yourself. This does not remove workspace data.

**Troubleshooting:** verify the exact package version is published, Node.js is 24+, the client uses the current-directory `.env` or `TRT_CONFIG_FILE`, and the selected roots still exist. Do not put GitHub or bearer tokens in client JSON.

## Method 2: GitHub clone

```sh
git clone https://github.com/<repository-owner>/trt-workspace-mcp.git
cd trt-workspace-mcp
npm ci
npm run setup
npm run build
npm start
```

The setup command asks for workspace paths. `npm start` runs stdio, suitable for a local MCP client. It does not require Docker, a VPS, or a fixed install path. The included `.env.example` is a template; it is not loaded automatically unless copied to `.env`.

For a non-interactive setup, set `TRT_SETUP_WORKSPACES` to comma-separated paths. `TRT_SETUP_CONFIG_FILE` and `TRT_SETUP_OVERWRITE=true` exist for scripted setup; avoid overwriting an existing configuration without reviewing its backup.

`npm run dev` runs the TypeScript source with automatic restart. Set `TRT_TRANSPORT=http` only when intentionally running a remote endpoint; HTTP requires a 32+ character bearer secret and binds to loopback unless the explicit container bind opt-in is set.

**Update:** `git pull --ff-only`, `npm ci`, and `npm run build`. Keep `.env` outside commits; the repository ignores it.

**Uninstall:** remove the clone and remove its client entry. Preserve or securely remove `.env` as appropriate; workspace data is stored separately and is not deleted with the clone.

**Troubleshooting:** run `node --version` and verify 24+, run `npm ci` from the repository root, set `cwd` to the clone root in the MCP client, and check that the configured roots exist and are readable by the local account.

### Windows PowerShell

Install Node.js 24+ and Git for Windows, clone with the commands above, and run `npm run setup` in PowerShell. At the prompt, enter absolute Windows paths (for example, the path returned by `(Resolve-Path .).Path`). Use commas between roots only when the paths themselves do not contain commas. Use `node` as the MCP command and point `args` at the clone's `dist/index.js`.

### Linux and macOS

Install Node.js 24+ and Git using your preferred package manager or Node version manager. Clone anywhere writable and follow the clone steps. Use `pwd -P` or `realpath` to obtain paths for client configuration.

### Termux / Ubuntu

Install Node.js 24+ and Git using the platform's supported package manager, then verify with `node --version` and `npm --version`. Use the same portable `git clone`, `npm ci`, `npm run setup`, and `npm run build` commands. Enter the actual paths displayed by the device; no Termux-specific path is assumed by the server.

## Method 3: Docker / Docker Compose

Docker is optional for the other two methods. For a local stdio client, build the image and use `docker run -i`:

```sh
docker build -t trt-workspace-mcp:local .
docker run --rm -i --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
  --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=bind,source=/absolute/path/to/workspace,target=/workspaces,readonly" \
  -e TRT_TRANSPORT=stdio -e TRT_WORKSPACE_ROOTS=/workspaces \
  -e TRT_GIT_ROOTS=/workspaces \
  trt-workspace-mcp:local
```

Use your platform's absolute path in the bind mount. For PowerShell, use `(Resolve-Path .).Path` as the `source`. The Docker entry point uses the same server and stdio protocol; keep `-i` so MCP input remains connected.

For remote HTTP, use `compose.yaml` after setting an external environment file, a workspace host directory, and an immutable GHCR image reference. Compose binds only `127.0.0.1:8787`, uses a private network, read-only root filesystem and workspace mount, resource limits, and a non-root container. See [Deployment](DEPLOYMENT.md).

**Update:** for local use, rebuild from the reviewed version. For remote use, deploy a tested digest through the manual workflow; do not deploy `latest`.

**Uninstall:** stop the named service with `docker compose down` from the deployment directory. Do not add `-v`; preserve the external environment file and bind-mounted workspace. Remove the specifically named image only if you no longer need it. Never prune unrelated images, volumes, containers, or networks.

**Troubleshooting:** check `docker compose config -q`, the container health state, port ownership on loopback, required environment variables, and host workspace read permissions. The container does not mount the Docker socket.

## Permissions and configuration

Review [.env.example](../.env.example), [Permissions](PERMISSIONS.md), and [Security](../SECURITY.md). The setup wizard keeps file deletion disabled unless you explicitly enable it and select delete roots. To enable local file writes, set `TRT_ENABLE_WORKSPACE_WRITES=true` and list only the intended directory in `TRT_WORKSPACE_WRITE_ROOTS`; retain client confirmation. Git mutations and push similarly require their separate root allowlists and global flags. The remote Compose workspace mount is read-only, so enabling a permission flag alone cannot make that mount writable.

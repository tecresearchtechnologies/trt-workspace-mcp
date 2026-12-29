# TRT Workspace MCP

TRT Workspace MCP is a TypeScript MCP server that combines confined workspace file access, Git operations, and GitHub REST API tools behind one server. It supports local MCP stdio and a single-principal, bearer-authenticated Streamable HTTP endpoint. It defaults to read-only behavior.

## Status

Implemented: filesystem access controls and tools; Git tools; GitHub repository, file, pull request, issue, workflow-run, release, and tag operations; local stdio; HTTP health/authentication; guarded writes; deployment assets; and automated tests. The GitHub API integration is native REST calls to GitHub's documented API; it does not embed or copy code from the upstream GitHub MCP server.

Not implemented: multi-user identity and per-user authorization, OAuth login, pull-request merge, automatic marketplace registration, and production deployment. HTTP mode is only appropriate for a single trusted principal behind a TLS reverse proxy. See [SECURITY.md](SECURITY.md).

## Architecture and upstreams

See [ARCHITECTURE.md](ARCHITECTURE.md) for module boundaries and upstream review. The maintained Filesystem server is `modelcontextprotocol/servers/src/filesystem` (npm package `@modelcontextprotocol/server-filesystem`); its current package requires Node.js 24+ and its distributed license file includes the project's MIT/Apache-2.0 transition terms. The maintained Git server is `modelcontextprotocol/servers/src/git`, a Python package (`mcp-server-git`, Python 3.11+, MIT), not a current Node package. GitHub's maintained official server is `github/github-mcp-server`, written in Go and MIT licensed. No upstream implementation code is copied here; this project uses the official TypeScript MCP SDK and GitHub REST API. Licenses and upstream status can change; consult the upstream license files before redistributing any upstream code.

## Requirements and installation

- Node.js 22 or later (supported LTS) and npm.
- Git for Git tools.
- A GitHub token only for GitHub tools. Use a fine-grained token restricted to the required repositories and minimum contents, pull-request, issue, Actions, and metadata permissions. Repository creation needs account/organization permissions and is intentionally unavailable with a read-only token.

```sh
npm ci
npm run build
```

Copy `.env.example` to `.env` for local use and set `TRT_WORKSPACE_ROOTS` to comma-separated absolute directories. Keep `.env` private; it is ignored by Git. Run `npm start` after building.

## Local stdio connection

Configure a compatible MCP client with a process entry similar to the following (use absolute paths):

```json
{
  "mcpServers": {
    "trt-workspace": {
      "command": "node",
      "args": ["/absolute/path/trt-workspace-mcp/dist/index.js"],
      "env": {
        "TRT_TRANSPORT": "stdio",
        "TRT_WORKSPACE_ROOTS": "/home/me/project,/home/me/notes",
        "TRT_GIT_ROOTS": "/home/me/project",
        "TRT_ENABLE_WORKSPACE_WRITES": "false",
        "TRT_ENABLE_GIT_MUTATIONS": "false",
        "TRT_ENABLE_GIT_PUSH": "false",
        "TRT_ENABLE_GITHUB_WRITES": "false"
      }
    }
  }
}
```

GitHub Copilot and other MCP clients use client-specific configuration locations and feature support. For Copilot, use its MCP server configuration UI/file and the stdio command above; do not assume every client supports every MCP capability. This repository does not publish or register the server in the ChatGPT marketplace. Client registration and marketplace submission are separate processes.

## Remote Streamable HTTP

Set `TRT_TRANSPORT=http`, `TRT_HTTP_HOST=127.0.0.1`, a unique `TRT_HTTP_BEARER_TOKEN` of at least 32 characters, and `TRT_HTTP_ALLOWED_ORIGINS` to a comma-separated allowlist of browser origins. Requests with an `Origin` header are denied unless it is listed; non-browser clients may omit it. The server requires `Content-Length` and limits MCP requests to 1 MiB. `/healthz` returns a minimal unauthenticated health response; `/mcp` requires bearer authentication.

Use Nginx with TLS in front of loopback HTTP; see [deploy/nginx-trt-workspace-mcp.conf](deploy/nginx-trt-workspace-mcp.conf). Never expose the Node listener directly to the Internet. This bearer-token mode is not a multi-tenant identity system. Do not share it among untrusted users.

## Configuration and permissions

| Variable | Default | Meaning |
|---|---|---|
| `TRT_TRANSPORT` | `stdio` | `stdio` or `http` |
| `TRT_WORKSPACE_ROOTS` | current directory | Comma-separated filesystem roots |
| `TRT_GIT_ROOTS` | workspace roots | Comma-separated allowed Git roots |
| `TRT_MAX_FILE_BYTES` | `1048576` | Maximum read/write file size |
| `TRT_ENABLE_WORKSPACE_WRITES` | `false` | Enables filesystem mutations |
| `TRT_ENABLE_GIT_MUTATIONS` | `false` | Enables branch, stage, commit, fetch, and pull |
| `TRT_ENABLE_GIT_PUSH` | `false` | Enables non-force Git pushes |
| `TRT_ENABLE_GITHUB_WRITES` | `false` | Enables GitHub changes |
| `TRT_HTTP_HOST` | `127.0.0.1` | HTTP binds to loopback only |
| `TRT_HTTP_PORT` | `8787` | HTTP port |
| `TRT_HTTP_BEARER_TOKEN` | unset | Required in HTTP mode; at least 32 characters |
| `TRT_HTTP_ALLOWED_ORIGINS` | empty | Browser origins allowed to call MCP |
| `GITHUB_TOKEN` | unset | GitHub API token, never logged |
| `GITHUB_OWNER` | empty | Default owner for GitHub tools |

Mutating tools require both the relevant server-side permission and an `approved: true` argument for that specific call. Clients should show and require user confirmation for these calls. Git commits only commit already-staged content; stage paths must be explicit. Pull is fast-forward-only and refuses a dirty worktree. Push has no force option. GitHub writes and workspace writes are disabled by default.

## Tool catalogue

**Filesystem (9):** `filesystem_list_directory`, `filesystem_read_file`, `filesystem_read_multiple_files`, `filesystem_write_file`, `filesystem_create_directory`, `filesystem_move`, `filesystem_search`, `filesystem_get_metadata`, `filesystem_edit_file`.

**Git (15):** `git_status`, `git_diff`, `git_log`, `git_list_branches`, `git_create_branch`, `git_switch_branch`, `git_stage_files`, `git_unstage_files`, `git_staged_change_hash`, `git_commit`, `git_repository_info`, `git_changed_files`, `git_fetch`, `git_pull`, `git_push`.

**GitHub (19):** `github_list_repositories`, `github_get_repository`, `github_create_repository`, `github_read_file`, `github_list_contents`, `github_get_commit`, `github_list_branches`, `github_write_file`, `github_create_branch`, `github_create_pull_request`, `github_get_pull_request`, `github_review_pull_request`, `github_list_issues`, `github_create_issue`, `github_update_issue`, `github_workflow_runs`, `github_workflow_logs`, `github_list_releases`, `github_list_tags`.

Workflow log archives are size-limited during download/extraction. Git commits require a reviewed staged-diff SHA-256; pushes require an expected HEAD SHA. Pull-request merging is not exposed.

See [docs/TOOLS.md](docs/TOOLS.md) for all parameters, outputs, required permissions, and common failures.

Additional guides: [installation](docs/INSTALLATION.md), [local stdio](docs/LOCAL-SETUP.md), [remote HTTP](docs/REMOTE-SETUP.md), [GitHub](docs/GITHUB-INTEGRATION.md), [permissions](docs/PERMISSIONS.md), [Ubuntu deployment](docs/DEPLOYMENT.md), [multi-VPS](docs/MULTI-VPS.md), and [client configuration](docs/CLIENT-CONFIGURATION.md).

## Multi-VPS deployment

Read [deploy/README.md](deploy/README.md). Deployment is Docker-free, manual, and scoped to one named GitHub Environment per run (`vps-1`, `vps-2`, or `vps-3`). Configure required reviewers on each Environment, target-specific secrets, and a required production approval before use. The workflow only deploys `main`, uses a commit/run-specific immutable release directory, retains previous releases, performs health checks, and rolls back on failure. No deployment script was run as part of this implementation.

## Development and troubleshooting

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run validate:deploy
```

- **A path is rejected:** use an absolute allowed root and ensure it exists; symlinks resolving outside an allowed root are rejected.
- **Writes are rejected:** set the specific permission variable and have the client send `approved: true`; both gates are required.
- **Git operations fail:** pass the repository directory (under `TRT_GIT_ROOTS`) and confirm it is a Git repository. Stage only explicit relative file paths.
- **GitHub responds 401/403:** verify token validity, repository access, and fine-grained token permissions. The API status and request ID are surfaced without printing the token.
- **HTTP returns 401/403/411/413:** check the bearer header, origin allowlist, and request body length/size. Nginx must forward `Authorization` and `Origin`.
- **systemd cannot start Node:** verify `/usr/bin/node` is Node.js 22+ and `/etc/trt-workspace-mcp.env` is readable by the service group.

Contributions: [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md).

# Architecture

Developed by **Brijesh Nishad | Full Stack Engineer**.

TRT Workspace MCP uses the TypeScript `@modelcontextprotocol/sdk` server and the same registered tools in both transports. npm, local clone, and Docker launch the same compiled implementation. It does not vendor upstream server code.

## Modules

- `src/config.ts`: parses and validates process configuration; read-only permission flags are the safe defaults.
- `src/cli.ts` and `scripts/setup.js`: portable command dispatcher, doctor checks, and secure interactive setup.
- `src/filesystem.ts`: workspace path resolution, canonical-root checks, bounded UTF-8 reads/writes, listing, search, metadata, movement, deletion gates, and exact single-occurrence edits.
- `src/git.ts`: root-confined repository checks and fixed-argument Git execution through `execFile` (no shell), with explicit staging, filter/hook controls, and reviewed commit/push state.
- `src/github.ts`: authenticated GitHub REST API wrapper with status/request-ID errors, bounded and token-redacted workflow-log extraction, and no token logging.
- `src/policy.ts`: per-capability permission and explicit approval checks.
- `src/audit.ts`: structured, stderr-only operation events without file content or credentials.
- `src/tools.ts`: MCP schemas, descriptions, names, dispatch, and mutation gates.
- `src/index.ts`: stdio and stateless Streamable HTTP startup, bearer authentication, origin/request-size checks, and health endpoint.
- `Dockerfile` and `compose.yaml`: multistage non-root container and loopback-only remote HTTP service.
- `deploy/`: Ubuntu Docker bootstrap, protected environment validation, Nginx example, and immutable-image deployment/rollback.

## Upstream comparison

Reviewed on 2026-12-28:

| Project | Current location / technology | License and maintenance observation | Integration |
|---|---|---|---|
| MCP Filesystem | `modelcontextprotocol/servers/src/filesystem`; npm `@modelcontextprotocol/server-filesystem` 2.6.0; Node >=24; SDK server/node libraries, Zod 4, minimatch, diff | Package declares `SEE LICENSE IN LICENSE`; repository license file describes MIT and Apache-2.0 contribution/relicensing terms. Repository was active on the reviewed date. | No direct dependency; this project implements its documented confined workspace semantics around the same official TypeScript MCP SDK and does not copy upstream code. |
| MCP Git | `modelcontextprotocol/servers/src/git`; Python `mcp-server-git`, Python >=3.11; click, GitPython, MCP Python SDK, Pydantic | `pyproject.toml` identifies MIT; repository was active on the reviewed date. | No maintained current TypeScript package was found at that path. Equivalent operations use Node `execFile` and explicit argument arrays. |
| GitHub MCP Server | `github/github-mcp-server`; Go, official MCP server and GitHub REST API integration | GitHub repository declares MIT and was active on the reviewed date. | The official server is a Go application rather than a reusable TypeScript package. This project calls GitHub's supported REST API with an environment-supplied token and does not copy its implementation. |

Upstream source and licenses:

- https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem
- https://github.com/modelcontextprotocol/servers/tree/main/src/git
- https://github.com/modelcontextprotocol/servers/blob/main/LICENSE
- https://github.com/github/github-mcp-server
- https://github.com/github/github-mcp-server/blob/main/LICENSE

Upstream package paths, requirements, dependencies, licenses, and maintenance state evolve. Check current upstream metadata before making distribution or compatibility claims.

## Request boundaries

Each tool validates at the operation boundary instead of trusting client-supplied paths or shell strings. HTTP requests use the same tool registration and policy as stdio. The remote bearer credential authenticates one trusted principal only; a multi-user server needs a real identity provider, per-user workspace mapping, and audited authorization before deployment.

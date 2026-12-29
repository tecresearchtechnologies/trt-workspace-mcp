# MCP client configuration

The server speaks MCP stdio locally and Streamable HTTP remotely. Local npm and source installs require Node.js 24 or later. Ensure the client process resolves `node` to Node.js 24+; an executable path can be used when the client's `PATH` differs from the terminal.

## VS Code with GitHub Copilot

In VS Code, use **Chat: Open Customizations > MCP Servers > Add Server > Command (stdio)** and select the intended configuration scope. Use:

- Command: `node`
- Arguments: `/absolute/path/to/trt-workspace-mcp/dist/cli.js start`
- Working directory: `/absolute/path/to/trt-workspace-mcp`
- Environment: `TRT_TRANSPORT=stdio`, `TRT_CONFIG_FILE=/absolute/path/to/trt-workspace-mcp/.env`

The Node.js executable must be version 24 or later. For the published npm package, use the `trt-workspace-mcp` executable with the same environment and working directory.

The portable Copilot user configuration format is JSONC with a top-level `mcpServers` object. Example for `~/.copilot/mcp-config.json`:

```json
{
  "mcpServers": {
    "trtWorkspace": {
      "type": "local",
      "command": "node",
      "args": ["/absolute/path/to/trt-workspace-mcp/dist/cli.js", "start"],
      "cwd": "/absolute/path/to/trt-workspace-mcp",
      "env": {
        "TRT_TRANSPORT": "stdio",
        "TRT_CONFIG_FILE": "/absolute/path/to/trt-workspace-mcp/.env"
      },
      "tools": ["*"]
    }
  }
}
```

The current VS Code documentation treats `.vscode/mcp.json` as an editor-managed legacy configuration for the Copilot harness; current native Copilot configuration uses `mcp-config.json` or workspace `.mcp.json`. Do not assume VS Code and Copilot CLI read the same config file in every version.

## GitHub Copilot CLI

Copilot CLI 1.0.129 documents local stdio entries in `~/.copilot/mcp-config.json`, `$COPILOT_HOME/mcp-config.json`, or a trusted workspace `.mcp.json`. It expects a top-level `mcpServers` object. The project `.mcp.json` is the workspace-scoped option and does not require changing the user's global MCP configuration. Copilot reads it only after the workspace is trusted. Example:

```json
{
  "mcpServers": {
    "trtWorkspace": {
      "type": "local",
      "command": "node",
      "args": ["/absolute/path/to/trt-workspace-mcp/dist/cli.js", "start"],
      "cwd": "/absolute/path/to/trt-workspace-mcp",
      "env": {
        "TRT_TRANSPORT": "stdio",
        "TRT_CONFIG_FILE": "/absolute/path/to/trt-workspace-mcp/.env"
      },
      "tools": ["*"]
    }
  }
}
```

The supported CLI command form is:

```sh
copilot mcp add trtWorkspace \
  --env TRT_TRANSPORT=stdio \
  --env TRT_WORKSPACE_ROOTS=/absolute/path/to/workspace \
  --env TRT_GIT_ROOTS=/absolute/path/to/workspace \
  --env TRT_ENABLE_WORKSPACE_WRITES=false \
  --env TRT_ENABLE_GIT_MUTATIONS=false \
  --env TRT_ENABLE_GIT_PUSH=false \
  --env TRT_ENABLE_GITHUB_WRITES=false \
  -- node /absolute/path/to/trt-workspace-mcp/dist/index.js
```

The CLI command writes its user config. `copilot mcp add` does not document a `cwd` option; use the JSON config when an explicit working directory or `.env` path is needed. VS Code's `.vscode/mcp.json` is not read directly by Copilot CLI; copy a compatible entry to `.mcp.json`/`mcp-config.json` and use `mcpServers`.

Keep personal absolute paths out of shared workspace configuration. Do not put bearer tokens or GitHub tokens into checked-in JSON. The local `.mcp.json` used for this checkout can be created from the example by replacing the paths and using the actual Node.js 24 executable. Copilot CLI skips workspace files until the folder is trusted. For a one-session connection without changing global settings, pass the config explicitly:

```sh
copilot --additional-mcp-config @/absolute/path/to/trt-workspace-mcp/.mcp.json
```

`copilot mcp list` and `copilot mcp get <name>` show configured entries, not live connection status. In an interactive Copilot CLI session, `/mcp list` reports connection state and `/mcp get <name>` shows the connected server's tools. If the server fails, check that Node resolves to version 24+, `npm run build` completed, the config file and roots exist, and the workspace is trusted (or use the one-session config option above). Do not use `COPILOT_ALLOW_ALL` to bypass the trust prompt; it also approves all tools. Verify with a harmless `filesystem_read` or `git_status` call; do not infer a working connection from `doctor` or unit tests alone.

## Other stdio clients

Use the client's documented local/stdio server entry and launch the built file:

```text
command: node
args: ["/absolute/path/to/trt-workspace-mcp/dist/cli.js", "start"]
environment:
  TRT_TRANSPORT=stdio
  TRT_CONFIG_FILE=/absolute/path/to/trt-workspace-mcp/.env
```

For npm, replace the command with `trt-workspace-mcp`. Preserve the `cwd` or `TRT_CONFIG_FILE` so the server loads the intended local configuration. Local stdio exposes only roots configured for the local process.

## ChatGPT remote MCP

ChatGPT's custom MCP connection requires a reachable HTTPS Streamable HTTP endpoint, typically `https://your-domain.example/mcp`, or a supported Secure MCP Tunnel for testing. Current OpenAI documentation lists custom MCP server connections for eligible Business and Enterprise/Edu workspaces on ChatGPT web; availability and administrator policies can change.

Configure the custom MCP connection in ChatGPT's Plugins/custom MCP UI. Choose authentication only if the current UI supports sending this server's static `Authorization: Bearer <token>` header. This implementation does not provide OAuth discovery or a per-user authorization flow. If the ChatGPT connection requires OAuth instead of static bearer credentials, this server is not compatible with that auth mode yet.

The HTTPS endpoint must terminate at Nginx or an equivalent TLS proxy and forward `Authorization`, `Origin`, and streaming requests. Add any caller `Origin` values to `TRT_HTTP_ALLOWED_ORIGINS`; an empty list rejects requests carrying a non-empty Origin. Keep HTTP bearer authentication enabled, roots explicit, and write permissions disabled unless separately approved. Verify tool discovery and a read-only call in ChatGPT.

A local stdio process is not reachable by ChatGPT's cloud service and does not grant it access to a local computer. Do not expose an unauthenticated HTTP endpoint. Deployment to GitHub does not publish or register a ChatGPT app.

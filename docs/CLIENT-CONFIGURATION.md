# MCP client configuration

## Stdio

Use the client-specific MCP server settings and the command:

```json
{
  "command": "node",
  "args": ["/absolute/path/trt-workspace-mcp/dist/index.js"],
  "env": {
    "TRT_TRANSPORT": "stdio",
    "TRT_WORKSPACE_ROOTS": "/home/me/project",
    "TRT_GIT_ROOTS": "/home/me/project"
  }
}
```

For GitHub Copilot, configure this as a local MCP server in the Copilot-supported settings for the client/IDE in use. Copilot surfaces and supported configuration formats can differ by product and version; consult the current client documentation. Do not assume a ChatGPT marketplace listing or automatic registration.

## Streamable HTTP

Point compatible clients to `https://mcp.example.com/mcp` and configure the bearer token through the client's secure credential mechanism. Avoid embedding production tokens in checked-in config. Some clients do not support custom bearer headers or remote Streamable HTTP; use stdio when unavailable.

Stdio requires local process execution and local workspace access. HTTP can reach only the server-configured workspace roots and requires network/TLS/auth configuration. Both use the same permission flags and tool schemas.

## Package executable

The `trt-workspace-mcp` executable is declared in `package.json`. Once a reviewed release is published to npm, clients can use `npx --yes trt-workspace-mcp`; until then, build the checkout and invoke `node /absolute/path/dist/index.js`.

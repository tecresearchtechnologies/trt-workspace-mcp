# Local stdio setup

Build the project and create a private MCP client configuration. Example:

```json
{
  "mcpServers": {
    "trt-workspace": {
      "command": "node",
      "args": ["/absolute/path/trt-workspace-mcp/dist/index.js"],
      "env": {
        "TRT_TRANSPORT": "stdio",
        "TRT_WORKSPACE_ROOTS": "/home/me/project",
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

Use absolute workspace paths. Multiple roots are comma-separated; do not put commas inside root names. Pass `GITHUB_TOKEN` only if GitHub tools are needed. Do not configure bearer HTTP secrets in stdio clients.

Stdio is a single local process. Client-specific configuration locations and feature support differ; see [CLIENT-CONFIGURATION.md](CLIENT-CONFIGURATION.md).

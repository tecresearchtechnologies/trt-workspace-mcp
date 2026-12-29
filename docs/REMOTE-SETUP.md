# Remote Streamable HTTP setup

Remote MCP requires a securely hosted HTTP server. A local stdio server is not accessible to ChatGPT's cloud service.

The Docker Compose configuration serves the same MCP tool registration and permission system over Streamable HTTP. It binds the container on `0.0.0.0:8787` only inside Docker, with host publishing restricted to `127.0.0.1:8787`. The `TRT_ALLOW_NON_LOOPBACK_BIND=true` opt-in is set only in the container configuration. Do not expose the container port publicly.

The external environment file must include an unquoted, unique `TRT_HTTP_BEARER_TOKEN` of at least 32 characters. Keep it outside Git and the image with mode 0600. The server requires bearer authentication for `/mcp`; `/healthz` is unauthenticated and returns only basic service health. Workspace roots inside the container are explicitly set to `/workspaces`; the corresponding host directory must be explicitly selected and mounted read-only.

## Nginx and streaming

Use the template at `deploy/nginx-trt-workspace-mcp.conf`. The deployment script replaces only `__APP_DOMAIN__` in a dedicated site file, backs up an existing dedicated file, runs `nginx -t`, and reloads only after a successful check. It refuses to overwrite a conflicting Nginx site entry. HTTPS must already have a valid certificate for the domain; the workflow does not provision certificates or DNS.

The proxy forwards `Authorization` and `Origin`, disables request/response buffering for `/mcp`, and uses long read/send timeouts for streaming. Preserve these settings in any equivalent proxy.

`TRT_HTTP_ALLOWED_ORIGINS` is an exact comma-separated allowlist. If a request supplies an Origin and it is not listed, `/mcp` returns 403. Requests without Origin are allowed for non-browser MCP clients. Only add the actual calling origin; the server's own hostname is not necessarily the client's origin.

## ChatGPT

Eligible ChatGPT Business and Enterprise/Edu workspaces can connect a custom MCP server from the current Plugins/custom MCP interface, subject to current plan and workspace policies. Provide the public HTTPS endpoint ending in `/mcp`; select a supported authentication option that sends the configured static bearer header. This server does not implement OAuth. If the current ChatGPT connector requires OAuth, do not claim compatibility until OAuth is implemented and tested.

After connection, verify tool discovery and a read-only tool call. Keep all write flags disabled unless independently authorized. The single bearer identity sees the same configured roots; this is not multi-user isolation. ChatGPT cannot access local files through a local stdio process.

See [Deployment](DEPLOYMENT.md) for the one-VPS deployment sequence and exact secrets. No VPS, DNS, firewall, TLS, or production configuration was changed during implementation.

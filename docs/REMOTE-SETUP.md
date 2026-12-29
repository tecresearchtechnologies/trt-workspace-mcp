# Remote Streamable HTTP setup

Use the systemd service bound to `127.0.0.1`; never expose the app port directly. Set `TRT_TRANSPORT=http`, a unique 32+ character bearer token, explicit workspace/Git roots, and browser origins in `/etc/trt-workspace-mcp.env`. Requests without `Origin` are permitted for non-browser MCP clients; any provided origin must be allowlisted.

Nginx terminates HTTPS and forwards `Authorization` and `Origin`. The server requires `Content-Length` on MCP POSTs and rejects requests larger than 1 MiB. Set a matching `client_max_body_size`. `/healthz` is unauthenticated and returns only service status. `/mcp` requires a bearer token.

This deployment is single-principal only. A shared bearer secret is not multi-user authorization. Do not share it across unrelated users. See [SECURITY.md](../SECURITY.md) before exposing any endpoint.

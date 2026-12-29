import { createServer, type Server } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Config } from "./config.js";
import { audit } from "./audit.js";
import { registerWorkspaceTools } from "./tools.js";

const maxRequestBytes = 1_048_576;

function makeServer(config: Config): McpServer {
  const server = new McpServer({ name: "trt-workspace-mcp", version: "1.0.0" });
  registerWorkspaceTools(server, config);
  return server;
}

function authorized(header: string | undefined, token: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function createHttpServer(config: Config): Server {
  return createServer({ maxHeaderSize: 16 * 1024 }, async (request, response) => {
    if (request.url === "/healthz" && request.method === "GET") {
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify({ status: "ok", service: "trt-workspace-mcp" }));
      return;
    }
    if (request.url !== "/mcp" || request.method !== "POST") {
      response.writeHead(404).end();
      return;
    }
    const origin = request.headers.origin;
    if (origin && !config.httpAllowedOrigins.has(origin)) {
      response.writeHead(403).end("Origin not allowed");
      return;
    }
    if (!authorized(request.headers.authorization, config.httpBearerToken)) {
      response.writeHead(401, { "www-authenticate": "Bearer" }).end("Unauthorized");
      return;
    }
    const contentLength = Number(request.headers["content-length"]);
    if (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > maxRequestBytes) {
      response.writeHead(contentLength > maxRequestBytes ? 413 : 411).end("Content-Length is required and must be within the request limit");
      return;
    }
    try {
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      const server = makeServer(config);
      await server.connect(transport);
      await transport.handleRequest(request, response);
      response.on("close", () => { void transport.close(); void server.close(); });
    } catch (error) {
      audit("http.mcp_error", { error: error instanceof Error ? error.name : "UnknownError" });
      if (!response.headersSent) response.writeHead(500).end("MCP request failed");
    }
  });
}

export function startHttpServer(config: Config): Server {
  const server = createHttpServer(config);
  server.listen(config.httpPort, config.httpHost, () => {
    audit("http.listen", { host: config.httpHost, port: config.httpPort });
  });
  return server;
}

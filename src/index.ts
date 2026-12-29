#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { audit } from "./audit.js";
import { loadConfig } from "./config.js";
import { startHttpServer } from "./http.js";
import { registerWorkspaceTools } from "./tools.js";

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.transport === "http") {
    const httpServer = startHttpServer(config);
    const shutdown = () => httpServer.close();
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return;
  }
  const server = new McpServer({ name: "trt-workspace-mcp", version: "1.0.0" });
  registerWorkspaceTools(server, config);
  await server.connect(new StdioServerTransport());
  const shutdown = () => { void server.close(); };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  audit("startup.error", { error: error instanceof Error ? error.name : "UnknownError" });
  process.exitCode = 1;
});

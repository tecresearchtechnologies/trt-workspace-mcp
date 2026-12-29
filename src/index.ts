#!/usr/bin/env node
import { config as loadDotEnv } from "dotenv";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { audit } from "./audit.js";
import { loadConfig } from "./config.js";
import { startHttpServer } from "./http.js";
import { registerWorkspaceTools } from "./tools.js";

function startupErrorDetail(error: unknown): string {
  let message = error instanceof Error ? error.message : "Unknown startup error";
  for (const secret of [process.env.GITHUB_TOKEN, process.env.TRT_HTTP_BEARER_TOKEN]) {
    if (secret) message = message.replaceAll(secret, "[REDACTED]");
  }
  return message
    .replace(/(?:[A-Za-z]:)?[/\\](?:[^/\\\s:'"]+[/\\])+[^/\\\s:'"]*/g, "[path]")
    .slice(0, 240);
}

async function main(): Promise<void> {
  loadDotEnv({ path: process.env.TRT_CONFIG_FILE ?? path.resolve(process.cwd(), ".env"), quiet: true });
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
  audit("startup.error", {
    error: error instanceof Error ? error.name : "UnknownError",
    detail: startupErrorDetail(error),
  });
  process.exitCode = 1;
});

#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { config as loadDotEnv } from "dotenv";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";

const help = `TRT Workspace MCP

Usage:
  trt-workspace-mcp [start]
  trt-workspace-mcp setup
  trt-workspace-mcp doctor
  trt-workspace-mcp --help

Commands:
  setup   Select workspace roots, permission profile, and transport
  start   Start the configured MCP server (stdio by default)
  doctor  Validate configuration and authorized roots

Configuration is read from TRT_CONFIG_FILE or .env in the current directory.
`;

async function doctor(): Promise<void> {
  loadDotEnv({ path: process.env.TRT_CONFIG_FILE ?? path.resolve(process.cwd(), ".env"), quiet: true });
  const config = loadConfig();
  const workspaceRoots = await Promise.all(config.workspaceRoots.map(async (root) => {
    const canonical = await fs.realpath(root);
    if (!(await fs.stat(canonical)).isDirectory()) throw new Error("A configured workspace root is not a directory");
    return canonical;
  }));
  const gitRoots = await Promise.all(config.gitRoots.map(async (root) => {
    const canonical = await fs.realpath(root);
    if (!(await fs.stat(canonical)).isDirectory()) throw new Error("A configured Git root is not a directory");
    return canonical;
  }));
  process.stdout.write(`Configuration valid\nTransport: ${config.transport}\n`);
  process.stdout.write(`Authorized workspaces: ${workspaceRoots.length}\nGit roots: ${gitRoots.length}\n`);
  process.stdout.write(`Workspace writes: ${config.workspaceWrites ? config.workspaceWriteRoots.length + " scoped root(s)" : "disabled"}\n`);
  process.stdout.write(`Filesystem deletion: ${config.filesystemDelete ? config.workspaceDeleteRoots.length + " scoped root(s)" : "disabled"}\n`);
  process.stdout.write(`Git mutations: ${config.gitMutations ? config.gitMutationRoots.length + " scoped root(s)" : "disabled"}\n`);
  process.stdout.write(`Git push: ${config.gitPush ? config.gitPushRoots.length + " scoped root(s)" : "disabled"}\n`);
  process.stdout.write(`GitHub token: ${config.githubToken ? "configured" : "not configured"}\n`);
  if (config.transport === "http" && config.httpBearerToken.length < 32) throw new Error("HTTP mode requires a 32+ character bearer token");
}

async function main(): Promise<void> {
  const [command, ...extra] = process.argv.slice(2);
  if (!command || command === "start") {
    if (extra.length) throw new Error("The start command accepts no additional arguments.");
    await import("./index.js");
    return;
  }
  if (command === "--help" || command === "-h" || command === "help") {
    if (extra.length) throw new Error("The help command accepts no additional arguments.");
    process.stdout.write(help);
    return;
  }
  if (command === "doctor") {
    if (extra.length) throw new Error("The doctor command accepts no additional arguments.");
    await doctor();
    return;
  }
  if (command === "setup") {
    if (extra.length) throw new Error("The setup command accepts no additional arguments.");
    const setupScript = fileURLToPath(new URL("../scripts/setup.js", import.meta.url));
    const result = spawnSync(process.execPath, [setupScript], { stdio: "inherit", env: process.env });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = result.status ?? 1;
    return;
  }
  throw new Error(`Unknown command '${command}'. Run trt-workspace-mcp --help.`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "Command failed"}\n`);
  process.exitCode = 1;
});

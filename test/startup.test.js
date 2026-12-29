import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { connect } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createHttpServer } from "../dist/http.js";
import { registerWorkspaceTools } from "../dist/tools.js";
import { loadConfig } from "../dist/config.js";

test("MCP registration exposes the unified tool namespaces", async (t) => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = new McpServer({ name: "test", version: "1" });
  registerWorkspaceTools(server, loadConfig({ ...process.env, TRT_TRANSPORT: "stdio", TRT_WORKSPACE_ROOTS: process.cwd() }));
  const client = new Client({ name: "test-client", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const tools = await client.listTools();
  const names = new Set(tools.tools.map((tool) => tool.name));
  assert.ok(names.has("filesystem_read_file"));
  assert.ok(names.has("git_stage_files"));
  assert.ok(names.has("github_create_pull_request"));
  assert.ok(tools.tools.length >= 30);
});

test("MCP filesystem mutations enforce enabled policy and explicit approval", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trt-mcp-policy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = loadConfig({
    ...process.env,
    TRT_TRANSPORT: "stdio",
    TRT_WORKSPACE_ROOTS: root,
    TRT_ENABLE_WORKSPACE_WRITES: "true",
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = new McpServer({ name: "policy-test", version: "1" });
  registerWorkspaceTools(server, config);
  const client = new Client({ name: "policy-client", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const denied = await client.callTool({ name: "filesystem_write_file", arguments: { path: "file.txt", content: "safe", approved: false } });
  assert.equal(denied.isError, true);
  const written = await client.callTool({ name: "filesystem_write_file", arguments: { path: "file.txt", content: "safe", approved: true } });
  assert.notEqual(written.isError, true);
  assert.equal(await readFile(path.join(root, "file.txt"), "utf8"), "safe");
});

test("stdio process starts and handles MCP initialize", async (t) => {
  const serverProcess = spawn(process.execPath, [path.resolve("dist/index.js")], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, TRT_TRANSPORT: "stdio", TRT_WORKSPACE_ROOTS: process.cwd() },
  });
  t.after(() => serverProcess.kill());
  const response = new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("stdio server did not respond")), 5000);
    serverProcess.stdout.on("data", (chunk) => {
      output += chunk.toString();
      const line = output.split("\n").find((item) => item.includes('"id":1'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
    });
    serverProcess.once("error", reject);
  });
  serverProcess.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } } })}\n`);
  const result = await response;
  assert.equal(result.result.serverInfo.name, "trt-workspace-mcp");
  serverProcess.kill();
});

test("HTTP transport exposes health and enforces authentication, origin, and request-size limits", async (t) => {
  const token = "0123456789abcdef0123456789abcdef";
  const config = loadConfig({
    ...process.env,
    TRT_TRANSPORT: "stdio",
    TRT_HTTP_BEARER_TOKEN: token,
    TRT_WORKSPACE_ROOTS: process.cwd(),
  });
  const server = createHttpServer(config);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}`;
  const health = await fetch(`${url}/healthz`);
  assert.equal(health?.status, 200);
  const originResponse = await fetch(`${url}/mcp`, { method: "POST", headers: { origin: "https://untrusted.example", "content-type": "application/json", "content-length": "2" }, body: "{}" });
  assert.equal(originResponse.status, 403);
  const response = await fetch(`${url}/mcp`, { method: "POST", headers: { "content-type": "application/json", "content-length": "2" }, body: "{}" });
  assert.equal(response.status, 401);
  const mcpClient = new Client({ name: "http-test-client", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await mcpClient.connect(transport);
  const tools = await mcpClient.listTools();
  assert.ok(tools.tools.some((tool) => tool.name === "filesystem_read_file"));
  await mcpClient.close();
  const oversizedStatus = await new Promise((resolve, reject) => {
    let responseText = "";
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(`POST /mcp HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${token}\r\nContent-Length: 1048577\r\nConnection: close\r\n\r\n`);
    });
    const timer = setTimeout(() => reject(new Error("Oversized request was not rejected")), 3000);
    socket.on("data", (chunk) => {
      responseText += chunk.toString();
      const line = responseText.split("\r\n", 1)[0];
      if (line) { clearTimeout(timer); resolve(line); socket.destroy(); }
    });
    socket.on("error", reject);
  });
  assert.match(oversizedStatus, /413/);
});

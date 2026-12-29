import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
  for (const name of [
    "filesystem_list", "filesystem_read", "filesystem_read_multiple_files", "filesystem_write",
    "filesystem_edit", "filesystem_create_directory", "filesystem_move", "filesystem_search",
    "filesystem_stat", "filesystem_delete", "git_status", "git_diff", "git_log",
    "git_branch_list", "git_branch_create", "git_fetch", "git_pull", "git_stage",
    "git_unstage", "git_commit", "git_push", "github_get_user", "github_list_repositories",
    "github_get_repository", "github_create_repository", "github_get_file",
    "github_create_or_update_file", "github_create_branch", "github_list_branches",
    "github_list_pull_requests", "github_get_pull_request", "github_create_pull_request",
    "github_merge_pull_request", "github_review_pull_request", "github_list_issues",
    "github_create_issue", "github_update_issue", "github_list_workflows",
    "github_get_workflow_runs", "github_workflow_logs", "github_list_releases",
    "github_create_release", "github_list_tags",
  ]) assert.ok(names.has(name), `${name} should be registered`);
  assert.ok(tools.tools.length >= 30);
});

test("MCP filesystem mutations enforce enabled policy and explicit approval", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trt-mcp-policy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = loadConfig({
    ...process.env,
    TRT_TRANSPORT: "stdio",
    TRT_WORKSPACE_ROOTS: root,
    TRT_WORKSPACE_WRITE_ROOTS: root,
    TRT_ENABLE_WORKSPACE_WRITES: "true",
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = new McpServer({ name: "policy-test", version: "1" });
  registerWorkspaceTools(server, config);
  const client = new Client({ name: "policy-client", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const denied = await client.callTool({ name: "filesystem_write", arguments: { path: "file.txt", content: "safe", approved: false } });
  assert.equal(denied.isError, true);
  const written = await client.callTool({ name: "filesystem_write", arguments: { path: "file.txt", content: "safe", approved: true } });
  assert.notEqual(written.isError, true);
  assert.equal(await readFile(path.join(root, "file.txt"), "utf8"), "safe");
});

test("filesystem deletion has a separate opt-in, root scope, and approval gate", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trt-mcp-delete-"));
  await writeFile(path.join(root, "file.txt"), "delete only on explicit approval");
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = loadConfig({
    ...process.env,
    TRT_TRANSPORT: "stdio",
    TRT_WORKSPACE_ROOTS: root,
    TRT_WORKSPACE_DELETE_ROOTS: root,
    TRT_ENABLE_FILESYSTEM_DELETE: "true",
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = new McpServer({ name: "delete-policy-test", version: "1" });
  registerWorkspaceTools(server, config);
  const client = new Client({ name: "delete-policy-client", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const unapproved = await client.callTool({
    name: "filesystem_delete",
    arguments: { path: "file.txt", approved: false },
  });
  assert.equal(unapproved.isError, true);
  assert.equal(await readFile(path.join(root, "file.txt"), "utf8"), "delete only on explicit approval");
  const approved = await client.callTool({
    name: "filesystem_delete",
    arguments: { path: "file.txt", approved: true },
  });
  assert.notEqual(approved.isError, true);
  await assert.rejects(readFile(path.join(root, "file.txt")), { code: "ENOENT" });
});

test("GitHub mutations require a separate permission profile even with per-call approval", async (t) => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = new McpServer({ name: "github-policy-test", version: "1" });
  const config = loadConfig({
    ...process.env,
    TRT_TRANSPORT: "stdio",
    TRT_WORKSPACE_ROOTS: process.cwd(),
    GITHUB_TOKEN: "mock-github-token",
    TRT_ENABLE_GITHUB_WRITES: "false",
  });
  registerWorkspaceTools(server, config);
  const client = new Client({ name: "github-policy-client", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const result = await client.callTool({
    name: "github_create_release",
    arguments: { owner: "example", repository: "repo", tag_name: "v1.0.0", name: "release", approved: true },
  });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /disabled/);
});

test("Git commits and pushes stay disabled unless each permission is enabled", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trt-mcp-git-policy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const base = {
    ...process.env,
    TRT_TRANSPORT: "stdio",
    TRT_WORKSPACE_ROOTS: root,
    TRT_GIT_ROOTS: root,
    TRT_GIT_MUTATION_ROOTS: root,
  };
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = new McpServer({ name: "git-policy-test", version: "1" });
  registerWorkspaceTools(server, loadConfig({ ...base, TRT_ENABLE_GIT_MUTATIONS: "false" }));
  const client = new Client({ name: "git-policy-client", version: "1" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const commit = await client.callTool({
    name: "git_commit",
    arguments: { repository: root, message: "not allowed", expected_staged_hash: "0".repeat(64), approved: true },
  });
  assert.equal(commit.isError, true);
  assert.match(commit.content[0].text, /Git mutations is disabled/);
  await client.close();
  await server.close();

  const [pushClientTransport, pushServerTransport] = InMemoryTransport.createLinkedPair();
  const pushServer = new McpServer({ name: "git-push-policy-test", version: "1" });
  registerWorkspaceTools(pushServer, loadConfig({
    ...base,
    TRT_ENABLE_GIT_MUTATIONS: "true",
    TRT_ENABLE_GIT_PUSH: "false",
  }));
  const pushClient = new Client({ name: "git-push-policy-client", version: "1" });
  t.after(async () => { await pushClient.close(); await pushServer.close(); });
  await Promise.all([pushServer.connect(pushServerTransport), pushClient.connect(pushClientTransport)]);
  const push = await pushClient.callTool({
    name: "git_push",
    arguments: { repository: root, branch: "main", expected_head: "0".repeat(40), approved: true },
  });
  assert.equal(push.isError, true);
  assert.match(push.content[0].text, /Git pushes is disabled/);
});

test("multiple workspaces keep file and Git mutation scopes independent", async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), "trt-mcp-isolation-"));
  const firstRoot = path.join(parent, "first");
  const secondRoot = path.join(parent, "second");
  await Promise.all([mkdir(firstRoot), mkdir(secondRoot)]);
  await writeFile(path.join(secondRoot, "read-only.txt"), "readable");
  t.after(() => rm(parent, { recursive: true, force: true }));
  for (const root of [firstRoot, secondRoot]) {
    const initialized = spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
    assert.equal(initialized.status, 0, initialized.stderr);
    const committed = spawnSync("git", [
      "-c", "user.name=Workspace Test", "-c", "user.email=test@example.invalid",
      "commit", "--allow-empty", "-m", "initial",
    ], { cwd: root, encoding: "utf8" });
    assert.equal(committed.status, 0, committed.stderr);
  }
  const config = loadConfig({
    ...process.env,
    TRT_TRANSPORT: "stdio",
    TRT_WORKSPACE_ROOTS: `${firstRoot},${secondRoot}`,
    TRT_WORKSPACE_WRITE_ROOTS: firstRoot,
    TRT_GIT_ROOTS: `${firstRoot},${secondRoot}`,
    TRT_GIT_MUTATION_ROOTS: firstRoot,
    TRT_ENABLE_WORKSPACE_WRITES: "true",
    TRT_ENABLE_GIT_MUTATIONS: "true",
  });
  assert.throws(() => loadConfig({
    ...process.env,
    TRT_WORKSPACE_ROOTS: firstRoot,
    TRT_WORKSPACE_WRITE_ROOTS: secondRoot,
  }), /contained within its corresponding read-only roots/);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = new McpServer({ name: "workspace-isolation-test", version: "1" });
  registerWorkspaceTools(server, config);
  const client = new Client({ name: "workspace-isolation-client", version: "1" });
  t.after(async () => { await client.close(); await server.close(); });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const firstWrite = await client.callTool({
    name: "filesystem_write",
    arguments: { path: path.join(firstRoot, "allowed.txt"), content: "allowed", approved: true },
  });
  assert.notEqual(firstWrite.isError, true);
  const secondRead = await client.callTool({ name: "filesystem_read", arguments: { path: path.join(secondRoot, "read-only.txt") } });
  assert.match(secondRead.content[0].text, /readable/);
  const secondWrite = await client.callTool({
    name: "filesystem_write",
    arguments: { path: path.join(secondRoot, "denied.txt"), content: "denied", approved: true },
  });
  assert.equal(secondWrite.isError, true);
  const firstBranch = await client.callTool({
    name: "git_branch_create",
    arguments: { repository: firstRoot, branch: "authorized-branch", approved: true },
  });
  assert.notEqual(firstBranch.isError, true);
  const secondBranch = await client.callTool({
    name: "git_branch_create",
    arguments: { repository: secondRoot, branch: "denied-branch", approved: true },
  });
  assert.equal(secondBranch.isError, true);
  assert.equal(await readFile(path.join(firstRoot, "allowed.txt"), "utf8"), "allowed");
  await assert.rejects(readFile(path.join(secondRoot, "denied.txt")));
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
  assert.ok(tools.tools.some((tool) => tool.name === "filesystem_read"));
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

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WorkspaceFilesystem } from "../dist/filesystem.js";
import { GitOperations } from "../dist/git.js";
import { loadConfig } from "../dist/config.js";
import { requireApproval } from "../dist/policy.js";
import { GitHubApi } from "../dist/github.js";

async function temporaryDirectory(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trt-workspace-mcp-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function config(root, overrides = {}) {
  return loadConfig({
    ...process.env,
    TRT_TRANSPORT: "stdio",
    TRT_WORKSPACE_ROOTS: root,
    TRT_GIT_ROOTS: root,
    TRT_MAX_FILE_BYTES: "32",
    ...overrides,
  });
}

test("filesystem confines access to configured roots", async (t) => {
  const root = await temporaryDirectory(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), "trt-outside-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const filesystem = new WorkspaceFilesystem(config(root));
  await writeFile(path.join(outside, "secret.txt"), "not available");
  await assert.rejects(filesystem.read(path.join(outside, "secret.txt")), /outside configured workspace roots/);
});

test("filesystem rejects symlink escapes and enforces size limits", async (t) => {
  const root = await temporaryDirectory(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), "trt-outside-"));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, "secret.txt"), "secret");
  await symlink(outside, path.join(root, "escape"));
  await symlink(path.join(outside, "missing"), path.join(root, "dangling"));
  await writeFile(path.join(root, "large.txt"), "x".repeat(33));
  const filesystem = new WorkspaceFilesystem(config(root));
  await assert.rejects(filesystem.read("escape/secret.txt"), /outside/);
  await assert.rejects(filesystem.write("dangling/file.txt", "unsafe"), /symbolic link/);
  await assert.rejects(filesystem.write("dangling", "unsafe"), /Dangling symbolic links/);
  await assert.rejects(filesystem.read("large.txt"), /size limit/);
  await assert.rejects(filesystem.write("too-large.txt", "x".repeat(33)), /size limit/);
});

test("filesystem search matches content and reports line positions", async (t) => {
  const root = await temporaryDirectory(t);
  await writeFile(path.join(root, "match.txt"), "first\nneedle\nlast\n");
  const result = await new WorkspaceFilesystem(config(root)).search(".", "needle", 10);
  assert.equal(result.filesScanned, 1);
  assert.equal(result.matches[0].path, "match.txt");
  assert.equal(result.matches[0].line, 2);
  assert.equal(result.truncated, false);
});

test("filesystem creates, edits, and moves files without overwriting", async (t) => {
  const root = await temporaryDirectory(t);
  const filesystem = new WorkspaceFilesystem(config(root));
  await filesystem.createDirectory("nested");
  await filesystem.write("nested/original.txt", "hello world");
  assert.equal(await filesystem.edit("nested/original.txt", "world", "there"), 1);
  await filesystem.move("nested/original.txt", "nested/renamed.txt");
  assert.equal(await filesystem.read("nested/renamed.txt"), "hello there");
  await assert.rejects(filesystem.move("nested/renamed.txt", "nested/renamed.txt"), /already exists/);
  const metadata = await filesystem.metadata("nested/renamed.txt");
  assert.equal(metadata.size, 11);
  assert.equal(metadata.isFile, true);
});

test("Git confines repositories and rejects traversal staging arguments", async (t) => {
  const root = await temporaryDirectory(t);
  const repository = path.join(root, "repo");
  await mkdir(repository);
  execFileSync("git", ["init", "-q", repository]);
  const git = new GitOperations(config(root));
  await assert.rejects(git.status(os.tmpdir()), /outside configured Git roots/);
  await assert.rejects(git.stage(repository, ["../outside"]), /must not traverse/);
  await assert.rejects(git.stage(repository, ["."]), /must not traverse/);
  await assert.rejects(git.createBranch(repository, "--upload-pack=bad", true), /Invalid branch name/);
  await writeFile(path.join(repository, "one.txt"), "1");
  await writeFile(path.join(repository, "two.txt"), "2");
  await git.stage(repository, ["one.txt"]);
  const staged = execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: repository, encoding: "utf8" }).trim();
  assert.equal(staged, "one.txt");
  assert.equal((await readFile(path.join(repository, "two.txt"), "utf8")), "2");
  await git.unstage(repository, ["one.txt"]);
  assert.equal(execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: repository, encoding: "utf8" }).trim(), "");
});

test("Git commits require the reviewed staged diff hash", async (t) => {
  const root = await temporaryDirectory(t);
  const repository = path.join(root, "repo");
  await mkdir(repository);
  execFileSync("git", ["init", "-q", repository]);
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repository });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: repository });
  const git = new GitOperations(config(root));
  await writeFile(path.join(repository, "file.txt"), "first");
  await git.stage(repository, ["file.txt"]);
  const reviewedHash = await git.stagedHash(repository);
  await writeFile(path.join(repository, "file.txt"), "second");
  await git.stage(repository, ["file.txt"]);
  await assert.rejects(git.commit(repository, "test change", reviewedHash), /changed after review/);
  const currentHash = await git.stagedHash(repository);
  await git.commit(repository, "test change", currentHash);
  assert.match(execFileSync("git", ["log", "-1", "--format=%s"], { cwd: repository, encoding: "utf8" }), /test change/);
});

test("mutations require enabled policy and explicit approval", () => {
  assert.throws(() => requireApproval(true, false, "Writes"), /disabled/);
  assert.throws(() => requireApproval(false, true, "Writes"), /explicit approval/);
  assert.doesNotThrow(() => requireApproval(true, true, "Writes"));
});

test("GitHub API failures surface status without leaking the token", async (t) => {
  const originalFetch = globalThis.fetch;
  const token = "test-token-that-must-not-leak";
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "Bad credentials" }), {
    status: 401, headers: { "content-type": "application/json", "x-github-request-id": "test-id" },
  });
  const api = new GitHubApi({ githubToken: token });
  await assert.rejects(api.repository("owner", "repo"), (error) => {
    assert.match(error.message, /HTTP 401/);
    assert.doesNotMatch(error.message, new RegExp(token));
    return true;
  });
});

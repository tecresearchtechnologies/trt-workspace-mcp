import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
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
    TRT_WORKSPACE_WRITE_ROOTS: root,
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

test("filesystem deletion requires a dedicated root and refuses symlinks and directories", async (t) => {
  const root = await temporaryDirectory(t);
  const outside = await temporaryDirectory(t);
  await writeFile(path.join(root, "delete-me.txt"), "temporary");
  await writeFile(path.join(outside, "keep.txt"), "keep");
  await symlink(path.join(outside, "keep.txt"), path.join(root, "linked.txt"));
  const denied = new WorkspaceFilesystem(config(root));
  await assert.rejects(denied.delete("delete-me.txt"), /Deletion is not authorized/);
  const filesystem = new WorkspaceFilesystem(config(root, {
    TRT_WORKSPACE_DELETE_ROOTS: root,
    TRT_ENABLE_FILESYSTEM_DELETE: "true",
  }));
  await assert.rejects(filesystem.delete("linked.txt"), /symlinks/);
  await assert.rejects(filesystem.delete("."), /regular files/);
  await filesystem.delete("delete-me.txt");
  await assert.rejects(readFile(path.join(root, "delete-me.txt")), { code: "ENOENT" });
  assert.equal(await readFile(path.join(outside, "keep.txt"), "utf8"), "keep");
  assert.throws(() => config(root, { TRT_WORKSPACE_DELETE_ROOTS: outside }), /contained within/);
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
  await assert.rejects(git.createBranch(repository, "+forced-update", true), /Invalid branch name/);
  await writeFile(path.join(repository, "one.txt"), "1");
  await writeFile(path.join(repository, "two.txt"), "2");
  await git.stage(repository, ["one.txt"]);
  const staged = execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: repository, encoding: "utf8" }).trim();
  assert.equal(staged, "one.txt");
  assert.equal((await readFile(path.join(repository, "two.txt"), "utf8")), "2");
  await git.unstage(repository, ["one.txt"]);
  assert.equal(execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: repository, encoding: "utf8" }).trim(), "");
  const filterMarker = path.join(root, "git-filter-ran");
  await writeFile(path.join(repository, ".gitattributes"), "*.txt filter=external\n");
  execFileSync("git", ["config", "filter.external.clean", `touch '${filterMarker}'; cat`], { cwd: repository });
  await assert.rejects(git.stage(repository, ["one.txt"]), /configured Git filters/);
  await assert.rejects(readFile(filterMarker), { code: "ENOENT" });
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

test("Git disables repository hooks and rejects custom remote protocols", async (t) => {
  const root = await temporaryDirectory(t);
  const repository = path.join(root, "repo");
  const hooks = path.join(root, "hooks");
  const marker = path.join(root, "hook-ran");
  await mkdir(repository);
  await mkdir(hooks);
  execFileSync("git", ["init", "-q", repository]);
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repository });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: repository });
  execFileSync("git", ["config", "core.hooksPath", hooks], { cwd: repository });
  await writeFile(path.join(hooks, "pre-commit"), `#!/bin/sh\ntouch '${marker}'\n`);
  await chmod(path.join(hooks, "pre-commit"), 0o755);
  const git = new GitOperations(config(root));
  await writeFile(path.join(repository, "file.txt"), "safe");
  await git.stage(repository, ["file.txt"]);
  await git.commit(repository, "test hook isolation", await git.stagedHash(repository));
  await assert.rejects(readFile(marker), { code: "ENOENT" });

  const remoteMarker = path.join(root, "remote-helper-ran");
  execFileSync("git", ["remote", "add", "unsafe", `ext::sh -c 'touch ${remoteMarker}'`], { cwd: repository });
  await assert.rejects(git.fetch(repository, "unsafe"), /HTTPS or SSH/);
  await assert.rejects(readFile(remoteMarker), { code: "ENOENT" });
});

test("Git repository information redacts credentials embedded in remote URLs", async (t) => {
  const root = await temporaryDirectory(t);
  const repository = path.join(root, "repo");
  await mkdir(repository);
  execFileSync("git", ["init", "-q", repository]);
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repository });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: repository });
  await writeFile(path.join(repository, "file.txt"), "safe");
  execFileSync("git", ["add", "file.txt"], { cwd: repository });
  execFileSync("git", ["commit", "-m", "initial"], { cwd: repository });
  execFileSync("git", ["remote", "add", "origin", "https://username:secret-token@github.com/example/repo.git?token=hidden"], { cwd: repository });
  const info = JSON.parse(await new GitOperations(config(root)).info(repository));
  assert.doesNotMatch(JSON.stringify(info), /secret-token|hidden/);
  assert.match(info.remotes[0], /https:\/\/github\.com\/example\/repo\.git/);
});

test("mutations require enabled policy and explicit approval", () => {
  assert.throws(() => requireApproval(true, false, "Writes"), /disabled/);
  assert.throws(() => requireApproval(false, true, "Writes"), /explicit approval/);
  assert.doesNotThrow(() => requireApproval(true, true, "Writes"));
});

test("non-loopback HTTP binds require the explicit container-only opt-in", () => {
  const base = { ...process.env, TRT_TRANSPORT: "http", TRT_HTTP_BEARER_TOKEN: "0123456789abcdef0123456789abcdef" };
  assert.throws(() => loadConfig({ ...base, TRT_HTTP_HOST: "0.0.0.0" }), /must be loopback/);
  assert.doesNotThrow(() => loadConfig({ ...base, TRT_HTTP_HOST: "0.0.0.0", TRT_ALLOW_NON_LOOPBACK_BIND: "true" }));
  assert.throws(() => loadConfig({ ...base, TRT_HTTP_HOST: "192.168.1.1", TRT_ALLOW_NON_LOOPBACK_BIND: "true" }), /must be loopback/);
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

test("GitHub read and write APIs call expected routes and confirm merges", async (t) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  let mergeConfirmed = true;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), method: options.method, body: options.body && JSON.parse(options.body) });
    const payload = String(url).endsWith("/pulls/7/merge")
      ? { merged: mergeConfirmed, sha: "abc123" }
      : String(url).endsWith("/user")
        ? { id: 12, login: "test-user" }
      : { id: 12, tag_name: "v1.2.3" };
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  };
  const api = new GitHubApi({ githubToken: "mock-token" });
  assert.deepEqual(await api.authenticatedUser(), { id: 12, login: "test-user" });
  await api.pullRequests("owner", "repo", "closed");
  const merged = await api.mergePullRequest("owner", "repo", 7, "squash", "release", "details");
  assert.equal(merged.merged, true);
  await api.workflows("owner", "repo");
  await api.createRelease("owner", "repo", "v1.2.3", "Release 1.2.3", "notes", "main", false, false);
  assert.match(requests[0].url, /\/user$/);
  assert.match(requests[1].url, /\/pulls\?state=closed/);
  assert.equal(requests[2].method, "PUT");
  assert.deepEqual(requests[2].body, { merge_method: "squash", commit_title: "release", commit_message: "details" });
  assert.match(requests[3].url, /\/actions\/workflows/);
  assert.equal(requests[4].method, "POST");
  assert.equal(requests[4].body.tag_name, "v1.2.3");
  mergeConfirmed = false;
  await assert.rejects(api.mergePullRequest("owner", "repo", 7, "merge"), /did not confirm/);
});

test("GitHub release inputs are constrained before a request is made", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => { throw new Error("unexpected API request"); };
  const api = new GitHubApi({ githubToken: "mock-token" });
  await assert.rejects(api.repository("..", "repo"), /Invalid GitHub owner/);
  await assert.rejects(api.repository("owner", ".."), /Invalid GitHub owner/);
  await assert.rejects(api.createRelease("owner", "repo", "../bad", "Release", "", "main", false, false), /Invalid release tag/);
  await assert.rejects(api.createRelease("owner", "repo", "v1", " ", "", "main", false, false), /name is required/);
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, mkdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validateProtectedEnvironment } from "../scripts/check-environment-reviewers.js";
import { parse } from "yaml";

async function temp(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "trt-deploy-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("deployment rollback swaps to the healthy previous release and restores on failed health", async (t) => {
  const root = await temp(t);
  const base = path.join(root, "app");
  const releases = path.join(base, "releases");
  const oldRelease = path.join(releases, "old");
  const newRelease = path.join(releases, "new");
  const bin = path.join(root, "bin");
  await mkdir(oldRelease, { recursive: true });
  await mkdir(newRelease, { recursive: true });
  await mkdir(bin);
  await writeFile(path.join(bin, "systemctl"), "#!/bin/sh\nexit 0\n");
  await chmod(path.join(bin, "systemctl"), 0o755);
  const health = path.join(root, "health-check");
  await writeFile(health, "#!/bin/sh\nexit \"${HEALTH_RESULT:-0}\"\n");
  await chmod(health, 0o755);
  const library = path.resolve("deploy/rollback-lib.sh");
  const pointers = async () => {
    await symlink(oldRelease, path.join(base, "previous"));
    await symlink(newRelease, path.join(base, "current"));
  };
  const args = ["-c", 'source "$1"; trt_rollback "$2" service "$3"', "test", library, base, health];
  await pointers();
  const success = spawnSync("bash", args, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(success.status, 0, success.stderr.toString());
  assert.equal(await realpath(path.join(base, "current")), oldRelease);

  await rm(path.join(base, "previous"));
  await rm(path.join(base, "current"));
  await pointers();
  const failure = spawnSync("bash", args, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HEALTH_RESULT: "1" } });
  assert.notEqual(failure.status, 0);
  assert.equal(await realpath(path.join(base, "current")), newRelease);
});

test("environment checker reports missing required keys without modifying the file", async (t) => {
  const root = await temp(t);
  const envFile = path.join(root, "service.env");
  const original = "TRT_TRANSPORT=http\nTRT_HTTP_BEARER_TOKEN=short\n";
  await writeFile(envFile, original);
  const checker = spawnSync("bash", [path.resolve("deploy/check-env.sh"), envFile], { encoding: "utf8" });
  assert.notEqual(checker.status, 0);
  assert.match(checker.stderr, /TRT_HTTP_BEARER_TOKEN/);
  assert.equal(await readFile(envFile, "utf8"), original);
});

test("environment merge preserves unspecified production keys and protects backups", async (t) => {
  const root = await temp(t);
  const existing = path.join(root, "existing.env");
  const incoming = path.join(root, "incoming.env");
  const output = path.join(root, "merged.env");
  await writeFile(existing, "TRT_HTTP_BEARER_TOKEN=old-token\nGITHUB_OWNER=preserved-owner\n");
  await writeFile(incoming, "TRT_HTTP_BEARER_TOKEN=new-token\nTRT_ENABLE_GITHUB_WRITES=false\n");
  const merger = spawnSync("python3", [path.resolve("deploy/merge-env-file.py"), existing, incoming, output], { encoding: "utf8" });
  assert.equal(merger.status, 0, merger.stderr);
  const merged = await readFile(output, "utf8");
  assert.match(merged, /TRT_HTTP_BEARER_TOKEN=new-token/);
  assert.match(merged, /GITHUB_OWNER=preserved-owner/);
  assert.match(merged, /TRT_ENABLE_GITHUB_WRITES=false/);
  assert.equal((await stat(output)).mode & 0o777, 0o600);
  await writeFile(incoming, "TRT_HTTP_BEARER_TOKEN=first\nTRT_HTTP_BEARER_TOKEN=second\n");
  const invalid = spawnSync("python3", [path.resolve("deploy/merge-env-file.py"), existing, incoming, output], { encoding: "utf8" });
  assert.notEqual(invalid.status, 0);
  assert.equal(await readFile(output, "utf8"), merged);
});

test("production environment validator requires a private bearer token and never echoes it", async (t) => {
  const root = await temp(t);
  const envFile = path.join(root, "app.env");
  const secret = "private-validation-token-0123456789abcdef";
  await writeFile(envFile, `TRT_HTTP_BEARER_TOKEN=${secret}\nTRT_ENABLE_WORKSPACE_WRITES=false\n`);
  const validator = path.resolve("scripts/validate-production-env.js");
  const valid = spawnSync(process.execPath, [validator, envFile], { encoding: "utf8" });
  assert.equal(valid.status, 0, valid.stderr);
  await writeFile(envFile, "TRT_HTTP_BEARER_TOKEN=short\n");
  const invalid = spawnSync(process.execPath, [validator, envFile], { encoding: "utf8" });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /TRT_HTTP_BEARER_TOKEN/);
  assert.doesNotMatch(invalid.stdout + invalid.stderr, new RegExp(secret));
});

test("deployment environment policy fails closed without required reviewers", () => {
  assert.throws(() => validateProtectedEnvironment("production", { protection_rules: [] }), /has no required reviewers/);
  assert.throws(() => validateProtectedEnvironment("production", { protection_rules: [{ type: "required_reviewers", reviewers: [] }] }), /has no required reviewers/);
  assert.doesNotThrow(() => validateProtectedEnvironment("production", {
    protection_rules: [{ type: "required_reviewers", reviewers: [{ type: "User", reviewer: { login: "deploy-approver" } }] }],
  }));
  assert.throws(() => validateProtectedEnvironment("vps-1", { protection_rules: [] }), /Unsupported/);
});

test("deployment and release workflows use manual, single-target, immutable-image gates", async () => {
  const deployText = await readFile(".github/workflows/deploy.yml", "utf8");
  const deploy = parse(deployText);
  assert.ok(deploy.on.workflow_dispatch);
  assert.equal(deploy.on.push, undefined);
  assert.equal(deploy.on.pull_request, undefined);
  assert.equal(deploy.jobs.deploy.environment, "production");
  assert.equal(Object.values(deploy.jobs).some((job) => job.strategy?.matrix), false);
  assert.match(deployText, /StrictHostKeyChecking=yes/);
  assert.match(deployText, /Manifest\.Digest/);
  assert.doesNotMatch(deployText, /docker\s+compose\s+down\s+-v/);
  assert.ok(deploy.jobs["build-and-scan"].steps.some((step) => step.uses?.startsWith("actions/upload-artifact@")));
  assert.ok(deploy.jobs.deploy.needs.includes("build-and-scan"));
  assert.ok(deploy.jobs.deploy.steps.some((step) => step.name?.includes("after Environment approval")));

  const release = parse(await readFile(".github/workflows/release.yml", "utf8"));
  assert.ok(release.on.workflow_dispatch);
  assert.ok(release.on.push.tags.includes("v*"));
  assert.equal(release.on.release, undefined);
  assert.equal(release.jobs["validate-and-release"].permissions["id-token"], "write");
  assert.ok(release.jobs["validate-and-release"].steps.some((step) => step.name?.includes("explicit workflow approval")));
});

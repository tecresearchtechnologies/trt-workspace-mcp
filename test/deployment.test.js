import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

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
  assert.match(checker.stderr, /Missing required environment key: TRT_WORKSPACE_ROOTS/);
  assert.match(checker.stderr, /TRT_HTTP_BEARER_TOKEN/);
  assert.equal(await readFile(envFile, "utf8"), original);
});

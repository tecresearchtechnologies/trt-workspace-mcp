import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const repo = process.cwd();
const deployScript = path.join(repo, "deploy/deploy-docker.sh");
const rollbackScript = path.join(repo, "deploy/rollback-docker.sh");
const image = (digest) => `ghcr.io/tecresearchtechnologies/trt-workspace-mcp@sha256:${digest.repeat(64)}`;

test("Docker deployment preserves config, rolls back failures, and supports explicit rollback", { timeout: 60_000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "trt-docker-deploy-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const base = path.join(root, "app");
  const state = path.join(base, "state");
  const workspace = path.join(root, "workspace");
  const nginxAvailable = path.join(root, "nginx/sites-available/trt-workspace-mcp.conf");
  const nginxEnabled = path.join(root, "nginx/sites-enabled/trt-workspace-mcp.conf");
  const bin = path.join(root, "bin");
  const certs = path.join(root, "certs/example.test");
  await Promise.all([
    mkdir(path.join(base, "state"), { recursive: true }),
    mkdir(path.join(root, "nginx/sites-available"), { recursive: true }),
    mkdir(path.join(root, "nginx/sites-enabled"), { recursive: true }),
    mkdir(path.join(root, "bin"), { recursive: true }),
    mkdir(certs, { recursive: true }),
    mkdir(workspace, { recursive: true }),
  ]);
  const initialToken = "initial-token-012345678901234567890123456789";
  const firstToken = "first-release-token-012345678901234567890123";
  const secondToken = "second-release-token-01234567890123456789012";
  await writeFile(path.join(base, ".env"), `TRT_HTTP_BEARER_TOKEN=${initialToken}\nKEEP_ME=old-value\n`, { mode: 0o600 });
  await writeFile(nginxAvailable, "server { server_name preexisting.example; }\n");
  await symlink(nginxAvailable, nginxEnabled);
  const certificate = spawnSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=example.test", "-addext", "subjectAltName=DNS:example.test",
    "-keyout", path.join(certs, "privkey.pem"), "-out", path.join(certs, "fullchain.pem"),
  ], { encoding: "utf8", timeout: 20_000 });
  assert.equal(certificate.status, 0, certificate.stderr);

  const fakeDocker = `#!/usr/bin/env bash
set -e
if [[ "$1" == info ]]; then exit 0; fi
if [[ "$1" != compose ]]; then exit 0; fi
case " $* " in
  *" version "*) exit 0 ;;
  *" config -q "*) exit 0 ;;
  *" pull "*) exit 0 ;;
  *" up -d "*) exit 0 ;;
  *" stop "*) exit 0 ;;
  *" ps -q "*)
    case "\${TRT_MCP_IMAGE:-}" in
      *"@sha256:bbbb"*) echo container-new ;;
      *"@sha256:cccc"*) echo container-new ;;
      *) echo container-old ;;
    esac
    exit 0
    ;;
esac
exit 0
`;
  await writeFile(path.join(bin, "docker"), fakeDocker);
  await writeFile(path.join(bin, "nginx"), "#!/bin/sh\nexit 0\n");
  await writeFile(path.join(bin, "systemctl"), "#!/bin/sh\nexit 0\n");
  await writeFile(path.join(bin, "getent"), "#!/bin/sh\necho 127.0.0.1\n");
  const healthChecker = path.join(root, "health-check");
  await writeFile(healthChecker, `#!/usr/bin/env bash
if [[ "\${1:-}" == container-new && "\${2:-}" == https://* && "\${TRT_TEST_FAIL_NEW_PUBLIC:-false}" == true ]]; then exit 1; fi
exit 0
`);
  for (const file of [path.join(bin, "docker"), path.join(bin, "nginx"), path.join(bin, "systemctl"), path.join(bin, "getent"), healthChecker]) {
    await chmod(file, 0o755);
  }

  const env = {
    ...process.env,
    HOME: root,
    PATH: `${bin}:${process.env.PATH}`,
    TRT_DOCKER_ROOT: base,
    TRT_DOCKER_STATE_DIR: state,
    TRT_DOCKER_ENV_FILE: path.join(base, ".env"),
    TRT_WORKSPACE_HOST_PATH: workspace,
    TRT_NGINX_SITES_AVAILABLE: nginxAvailable,
    TRT_NGINX_SITES_ENABLED: nginxEnabled,
    TRT_NGINX_BACKUP_DIR: path.join(state, "nginx-backups"),
    TRT_CERTIFICATE_ROOT: path.join(root, "certs"),
    TRT_DOCKER_DEPLOY_LIB: path.join(repo, "deploy/docker-deploy-lib.sh"),
    TRT_ENV_MERGER: path.join(repo, "deploy/merge-env-file.py"),
    TRT_ENV_CHECKER: path.join(repo, "deploy/check-env.sh"),
    TRT_HEALTH_CHECKER: healthChecker,
  };
  const composeFile = path.join(repo, "compose.yaml");
  const nginxTemplate = path.join(repo, "deploy/nginx-trt-workspace-mcp.conf");
  const inputs = async (id, token) => {
    const prefix = `/tmp/trt-workspace-mcp-${id}`;
    const paths = [`${prefix}.compose.yaml`, `${prefix}.env`, `${prefix}.nginx.conf`];
    await writeFile(paths[0], await readFile(composeFile));
    await writeFile(paths[1], `TRT_HTTP_BEARER_TOKEN=${token}\n`, { mode: 0o600 });
    await writeFile(paths[2], await readFile(nginxTemplate));
    return paths;
  };
  const deploy = async (id, digest, token, extraEnv = {}) => {
    const [composePath, environmentPath, nginxPath] = await inputs(id, token);
    return spawnSync("bash", [
      deployScript, image(digest), id, composePath, environmentPath, "example.test", nginxPath,
    ], { encoding: "utf8", env: { ...env, ...extraEnv }, timeout: 20_000 });
  };
  const firstId = `${"a".repeat(40)}-1-1`;
  const first = await deploy(firstId, "a", firstToken);
  assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
  assert.equal(await realpath(path.join(base, "current")), path.join(base, "releases", firstId));
  assert.match(await readFile(path.join(base, ".env"), "utf8"), /KEEP_ME=old-value/);
  assert.match(await readFile(path.join(base, ".env"), "utf8"), new RegExp(firstToken));
  assert.equal((await stat(path.join(base, ".env"))).mode & 0o777, 0o600);
  assert.doesNotMatch(first.stdout + first.stderr, new RegExp(firstToken));

  const failedId = `${"b".repeat(40)}-2-1`;
  const failed = await deploy(failedId, "b", secondToken, { TRT_TEST_FAIL_NEW_PUBLIC: "true" });
  assert.notEqual(failed.status, 0);
  assert.equal(await realpath(path.join(base, "current")), path.join(base, "releases", firstId));
  assert.match(await readFile(path.join(base, ".env"), "utf8"), new RegExp(firstToken));
  assert.match(await readFile(nginxAvailable, "utf8"), /example\.test/);
  assert.doesNotMatch(failed.stdout + failed.stderr, new RegExp(secondToken));

  const secondId = `${"c".repeat(40)}-3-1`;
  const second = await deploy(secondId, "c", secondToken);
  assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
  assert.equal(await realpath(path.join(base, "current")), path.join(base, "releases", secondId));
  assert.match(await readFile(path.join(base, ".env"), "utf8"), new RegExp(secondToken));
  const previousNginxBackup = (await readFile(path.join(state, "previous.nginx"), "utf8")).trim();
  assert.ok(previousNginxBackup.startsWith(`${path.join(state, "nginx-backups")}${path.sep}`), previousNginxBackup);
  assert.ok((await stat(previousNginxBackup)).isFile(), previousNginxBackup);

  const rollback = (overrides = {}) => spawnSync("bash", [rollbackScript], {
    encoding: "utf8",
    timeout: 20_000,
    env: {
      ...env,
      TRT_DOCKER_DEPLOY_LIB: path.join(repo, "deploy/docker-deploy-lib.sh"),
      TRT_HEALTH_CHECKER: healthChecker,
      ...overrides,
    },
  });
  const reverted = rollback();
  assert.equal(reverted.status, 0, `${reverted.stdout}\n${reverted.stderr}`);
  assert.equal(await realpath(path.join(base, "current")), path.join(base, "releases", firstId));
  assert.match(await readFile(path.join(base, ".env"), "utf8"), new RegExp(firstToken));
  const failedRollback = rollback({ TRT_TEST_FAIL_NEW_PUBLIC: "true" });
  assert.notEqual(failedRollback.status, 0);
  assert.equal(await realpath(path.join(base, "current")), path.join(base, "releases", firstId));
  assert.match(await readFile(path.join(base, ".env"), "utf8"), new RegExp(firstToken));
  const restored = rollback();
  assert.equal(restored.status, 0, `${restored.stdout}\n${restored.stderr}`);
  assert.equal(await realpath(path.join(base, "current")), path.join(base, "releases", secondId));
  assert.match(await readFile(path.join(base, ".env"), "utf8"), new RegExp(secondToken));
});

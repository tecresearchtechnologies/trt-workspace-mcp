import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const repo = process.cwd();
const npmCli = process.env.npm_execpath;

function runNode(script, args, options = {}) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", ...options });
}

function cleanServerEnvironment() {
  const environment = { ...process.env };
  for (const key of Object.keys(environment)) {
    if (key.startsWith("TRT_") || key === "GITHUB_TOKEN" || key === "GITHUB_OWNER") delete environment[key];
  }
  return environment;
}

test("npm package installs independently and serves an isolated sample workspace over stdio", { timeout: 120_000 }, async (t) => {
  if (!npmCli) return t.skip("Run through npm so npm_execpath is available.");
  const temporary = await mkdtemp(path.join(os.tmpdir(), "trt-install-test-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const packDirectory = path.join(temporary, "pack");
  const installDirectory = path.join(temporary, "install");
  const workspace = path.join(temporary, "sample-project");
  await Promise.all([mkdir(packDirectory), mkdir(installDirectory), mkdir(workspace)]);
  await writeFile(path.join(workspace, "inside.txt"), "workspace data\n");
  await writeFile(path.join(temporary, "outside.txt"), "must remain inaccessible\n");
  const pack = spawnSync(process.execPath, [npmCli, "pack", "--json", "--pack-destination", packDirectory], {
    cwd: repo,
    encoding: "utf8",
  });
  assert.equal(pack.status, 0, pack.stderr);
  const packed = JSON.parse(pack.stdout)[0];
  const packageManifest = JSON.parse(await readFile(path.join(repo, "package.json"), "utf8"));
  const sourceLock = JSON.parse(await readFile(path.join(repo, "package-lock.json"), "utf8"));
  const localPackage = `file:../pack/${packed.filename}`;
  const fixtureName = "trt-package-install-fixture";
  const lockPackages = Object.fromEntries(
    Object.entries(sourceLock.packages).filter(([name]) => name.startsWith("node_modules/")),
  );
  const fixtureManifest = {
    name: fixtureName,
    version: "1.0.0",
    private: true,
    dependencies: { "trt-workspace-mcp": localPackage },
  };
  const fixtureLock = {
    name: fixtureName,
    version: "1.0.0",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: fixtureName, version: "1.0.0", dependencies: fixtureManifest.dependencies },
      "node_modules/trt-workspace-mcp": {
        version: packageManifest.version,
        resolved: localPackage,
        license: packageManifest.license,
        bin: packageManifest.bin,
        engines: packageManifest.engines,
        dependencies: packageManifest.dependencies,
      },
      ...lockPackages,
    },
  };
  await Promise.all([
    writeFile(path.join(installDirectory, "package.json"), `${JSON.stringify(fixtureManifest, null, 2)}\n`),
    writeFile(path.join(installDirectory, "package-lock.json"), `${JSON.stringify(fixtureLock, null, 2)}\n`),
  ]);
  const install = spawnSync(process.execPath, [
    npmCli, "ci", "--prefix", installDirectory, "--ignore-scripts", "--no-audit", "--no-fund",
  ], {
    cwd: temporary,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      npm_config_cache: process.env.npm_config_cache ?? path.join(os.homedir(), ".npm"),
    },
  });
  assert.equal(install.status, 0, `${install.stdout}\n${install.stderr}`);

  const packageRoot = path.join(installDirectory, "node_modules/trt-workspace-mcp");
  const cliFile = path.join(packageRoot, "dist/cli.js");
  assert.equal((await stat(cliFile)).isFile(), true);
  const help = spawnSync(process.execPath, [cliFile, "--help"], { cwd: workspace, encoding: "utf8" });
  assert.equal(help.status, 0, `${help.stdout}\n${help.stderr}`);
  assert.match(help.stdout, /doctor/);

  const setup = spawnSync(process.execPath, [cliFile, "setup"], {
    cwd: workspace,
    env: {
      ...cleanServerEnvironment(),
      TRT_SETUP_WORKSPACES: workspace,
      TRT_SETUP_CONFIG_FILE: path.join(workspace, ".env"),
    },
  });
  assert.equal(setup.status, 0, setup.stderr);
  const configPath = path.join(workspace, ".env");
  const initialConfig = await readFile(configPath, "utf8");
  assert.match(initialConfig, /TRT_ENABLE_WORKSPACE_WRITES=false/);
  assert.match(initialConfig, /TRT_ENABLE_FILESYSTEM_DELETE=false/);
  assert.equal((await stat(configPath)).mode & 0o777, 0o600);
  const overwrite = spawnSync(process.execPath, [cliFile, "setup"], {
    cwd: workspace,
    env: {
      ...cleanServerEnvironment(),
      TRT_SETUP_WORKSPACES: workspace,
      TRT_SETUP_CONFIG_FILE: configPath,
      TRT_SETUP_OVERWRITE: "true",
    },
  });
  assert.equal(overwrite.status, 0, overwrite.stderr);
  const backupName = (await readdir(workspace)).find((name) => name.startsWith(".env.backup-"));
  assert.ok(backupName, "existing local configuration should be retained as a backup");
  assert.equal(await readFile(path.join(workspace, backupName), "utf8"), initialConfig);

  const doctor = spawnSync(process.execPath, [cliFile, "doctor"], {
    cwd: workspace,
    env: { ...cleanServerEnvironment(), TRT_CONFIG_FILE: configPath },
    encoding: "utf8",
  });
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.match(doctor.stdout, /Configuration valid/);

  const serverFile = path.join(packageRoot, "dist/index.js");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cliFile, "start"],
    cwd: workspace,
    stderr: "pipe",
    env: { ...cleanServerEnvironment(), TRT_CONFIG_FILE: configPath, TRT_TRANSPORT: "stdio" },
  });
  let serverStderr = "";
  transport.stderr?.on("data", (chunk) => { serverStderr += chunk.toString(); });
  const client = new Client({ name: "installation-acceptance", version: "1" });
  let clientClosed = false;
  try {
    await client.connect(transport);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : "MCP connection failed"}\n${serverStderr}`, { cause: error });
  }
  t.after(async () => { if (!clientClosed) await client.close(); });

  const listing = await client.callTool({ name: "filesystem_list", arguments: { path: "." } });
  assert.match(listing.content[0].text, /inside\.txt/);
  assert.doesNotMatch(listing.content[0].text, /outside\.txt/);
  const read = await client.callTool({ name: "filesystem_read", arguments: { path: "inside.txt" } });
  assert.match(read.content[0].text, /workspace data/);
  const outside = await client.callTool({ name: "filesystem_read", arguments: { path: "../outside.txt" } });
  assert.equal(outside.isError, true);
  const deniedWrite = await client.callTool({
    name: "filesystem_write",
    arguments: { path: "change.txt", content: "not written", approved: true },
  });
  assert.equal(deniedWrite.isError, true);

  const gitInit = spawnSync("git", ["init", "-q"], { cwd: workspace, encoding: "utf8" });
  assert.equal(gitInit.status, 0, gitInit.stderr);
  const status = await client.callTool({ name: "git_status", arguments: { repository: workspace } });
  assert.notEqual(status.isError, true);
  await client.close();
  clientClosed = true;

  const enabledConfig = initialConfig
    .replace("TRT_ENABLE_WORKSPACE_WRITES=false", "TRT_ENABLE_WORKSPACE_WRITES=true")
    .replace('TRT_WORKSPACE_WRITE_ROOTS=""', `TRT_WORKSPACE_WRITE_ROOTS=${JSON.stringify(workspace)}`);
  const enabledPath = path.join(workspace, ".env.write-enabled");
  await writeFile(enabledPath, enabledConfig, { mode: 0o600 });
  const writeTransport = new StdioClientTransport({
    command: process.execPath,
    args: [serverFile],
    cwd: workspace,
    env: { ...cleanServerEnvironment(), TRT_CONFIG_FILE: enabledPath, TRT_TRANSPORT: "stdio" },
  });
  const writeClient = new Client({ name: "installation-write-acceptance", version: "1" });
  let writeClientClosed = false;
  await writeClient.connect(writeTransport);
  t.after(async () => { if (!writeClientClosed) await writeClient.close(); });
  const written = await writeClient.callTool({
    name: "filesystem_write",
    arguments: { path: "change.txt", content: "approved change", approved: true },
  });
  assert.notEqual(written.isError, true);
  assert.equal(await readFile(path.join(workspace, "change.txt"), "utf8"), "approved change");
  await writeClient.close();
  writeClientClosed = true;
});

test("interactive setup rejects unapproved and nonexistent workspaces", async (t) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "trt-setup-test-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const setupScript = path.resolve("scripts/setup.js");
  const bad = runNode(setupScript, [], {
    cwd: temporary,
    env: { ...process.env, TRT_SETUP_WORKSPACES: path.join(temporary, "missing"), TRT_SETUP_CONFIG_FILE: path.join(temporary, "no.env") },
  });
  assert.notEqual(bad.status, 0);
  await assert.rejects(readFile(path.join(temporary, "no.env")));
  const empty = runNode(setupScript, [], {
    cwd: temporary,
    env: { ...process.env, TRT_SETUP_WORKSPACES: "", TRT_SETUP_CONFIG_FILE: path.join(temporary, "empty.env") },
  });
  assert.notEqual(empty.status, 0);
});

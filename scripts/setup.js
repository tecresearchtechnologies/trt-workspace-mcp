import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { chmod, copyFile, lstat, mkdir, open, realpath, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { pathToFileURL } from "node:url";

const separator = path.sep;

function inside(root, target) {
  return target === root || target.startsWith(root.endsWith(separator) ? root : root + separator);
}

async function promptValues() {
  const interactive = stdin.isTTY;
  if (!interactive && process.env.TRT_SETUP_WORKSPACES === undefined) {
    throw new Error("Run trt-workspace-mcp setup interactively or provide TRT_SETUP_WORKSPACES.");
  }
  const prompt = interactive ? createInterface({ input: stdin, output: stdout }) : undefined;
  const ask = async (message, fallback = "") => {
    if (process.env.TRT_SETUP_WORKSPACES !== undefined && !interactive) return fallback;
    const answer = await prompt.question(`${message}${fallback ? ` [${fallback}]` : ""}: `);
    return answer.trim() || fallback;
  };
  try {
    const workspaceValue = process.env.TRT_SETUP_WORKSPACES ?? await ask(
      `Authorized workspace directory paths (comma-separated; ${process.platform})`,
    );
    const roots = await existingDirectories(workspaceValue);
    const gitValue = process.env.TRT_SETUP_GIT_ROOTS ?? await ask("Git repository roots (comma-separated subset)", roots.join(","));
    const gitRoots = await subsetDirectories(gitValue, roots, "Git roots");
    const profile = process.env.TRT_SETUP_PROFILE ?? await ask(
      "Permission profile: readonly, workspace-write, git-mutation, github-write, deployment",
      "readonly",
    );
    if (!["readonly", "workspace-write", "git-mutation", "github-write", "deployment"].includes(profile)) {
      throw new Error("Select readonly, workspace-write, git-mutation, github-write, or deployment.");
    }
    const transport = process.env.TRT_SETUP_TRANSPORT ?? await ask("Transport: stdio or http", "stdio");
    if (transport !== "stdio" && transport !== "http") throw new Error("Transport must be stdio or http.");
    const deleteValue = process.env.TRT_SETUP_ENABLE_DELETE ??
      (await ask("Enable explicit regular-file deletion? yes or no", "no")).toLowerCase();
    if (!["true", "false", "yes", "no"].includes(deleteValue)) throw new Error("Deletion choice must be yes or no.");
    const filesystemDelete = deleteValue === "true" || deleteValue === "yes";
    const workspaceDeleteRoots = filesystemDelete
      ? await subsetDirectories(
        process.env.TRT_SETUP_DELETE_ROOTS ?? await ask("Workspace roots authorized for file deletion (comma-separated)"),
        roots,
        "Workspace delete roots",
      )
      : [];
    if (filesystemDelete && !workspaceDeleteRoots.length) {
      throw new Error("Deletion requires at least one explicitly selected workspace root.");
    }

    let workspaceWriteRoots = [];
    let gitMutationRoots = [];
    let githubWrites = false;
    if (profile === "workspace-write") {
      const value = process.env.TRT_SETUP_WRITE_ROOTS ?? await ask("Workspace roots allowed to write (comma-separated)");
      workspaceWriteRoots = await subsetDirectories(value, roots, "Workspace write roots");
      if (!workspaceWriteRoots.length) throw new Error("Workspace-write profile requires at least one explicitly selected write root.");
    } else if (profile === "git-mutation") {
      const value = process.env.TRT_SETUP_GIT_MUTATION_ROOTS ?? await ask("Git roots allowed to mutate (comma-separated)");
      gitMutationRoots = await subsetDirectories(value, gitRoots, "Git mutation roots");
      if (!gitMutationRoots.length) throw new Error("Git-mutation profile requires at least one explicitly selected mutation root.");
    } else if (profile === "github-write") {
      githubWrites = true;
    }
    const owner = process.env.TRT_SETUP_GITHUB_OWNER ?? await ask("Default GitHub owner (optional)");
    if (owner && !/^[A-Za-z0-9-]+$/.test(owner)) throw new Error("GitHub owner must contain only letters, numbers, and hyphens.");

    return {
      roots, gitRoots, workspaceWriteRoots, workspaceDeleteRoots, gitMutationRoots,
      filesystemDelete, profile, transport, githubWrites, owner, prompt,
    };
  } catch (error) {
    prompt?.close();
    throw error;
  }
}

async function existingDirectories(value) {
  const inputs = value.split(",").map((item) => item.trim()).filter(Boolean);
  if (!inputs.length) throw new Error("Select at least one workspace directory; access is not granted to the whole filesystem.");
  const roots = [];
  for (const input of inputs) {
    if (input.includes("\n") || input.includes("\r")) throw new Error("Workspace paths must not contain line breaks.");
    const canonical = await realpath(path.resolve(input));
    if (!(await stat(canonical)).isDirectory()) throw new Error("Every selected workspace path must be an existing directory.");
    if (canonical.includes(",")) throw new Error("Workspace paths containing commas are not supported.");
    if (!roots.includes(canonical)) roots.push(canonical);
  }
  return roots;
}

async function subsetDirectories(value, parents, name) {
  if (!value.trim()) return [];
  const selected = await existingDirectories(value);
  if (selected.some((item) => !parents.some((parent) => inside(parent, item)))) {
    throw new Error(`${name} must be contained in the selected workspace roots.`);
  }
  return selected;
}

async function writeConfig(configuration) {
  const {
    roots, gitRoots, workspaceWriteRoots, workspaceDeleteRoots, gitMutationRoots,
    filesystemDelete, profile, transport, githubWrites, owner,
  } = configuration;
  const target = path.resolve(process.env.TRT_SETUP_CONFIG_FILE ?? ".env");
  await mkdir(path.dirname(target), { recursive: true });
  let exists = false;
  try {
    const info = await lstat(target);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("The local configuration path must be a regular file.");
    exists = true;
  } catch (error) {
    if (error instanceof Error && error.message === "The local configuration path must be a regular file.") throw error;
    if (error.code !== "ENOENT") throw error;
  }
  if (exists && process.env.TRT_SETUP_OVERWRITE !== "true") {
    if (!configuration.prompt) throw new Error("Configuration exists; set TRT_SETUP_OVERWRITE=true only after reviewing it.");
    const answer = await configuration.prompt.question(`${target} exists. Back it up and replace it? [y/N] `);
    if (!["y", "yes"].includes(answer.trim().toLowerCase())) {
      stdout.write("Setup left the existing configuration unchanged.\n");
      return false;
    }
  }

  const httpToken = transport === "http"
    ? process.env.TRT_HTTP_BEARER_TOKEN ?? randomBytes(32).toString("hex")
    : "";
  if (transport === "http" && httpToken.length < 32) throw new Error("TRT_HTTP_BEARER_TOKEN must contain at least 32 characters.");
  const content = [
    `TRT_TRANSPORT=${transport}`,
    "TRT_HTTP_HOST=127.0.0.1",
    "TRT_HTTP_PORT=8787",
    `TRT_HTTP_BEARER_TOKEN=${httpToken}`,
    "TRT_HTTP_ALLOWED_ORIGINS=",
    `TRT_WORKSPACE_ROOTS=${JSON.stringify(roots.join(","))}`,
    `TRT_WORKSPACE_WRITE_ROOTS=${JSON.stringify(workspaceWriteRoots.join(","))}`,
    `TRT_WORKSPACE_DELETE_ROOTS=${JSON.stringify(workspaceDeleteRoots.join(","))}`,
    `TRT_GIT_ROOTS=${JSON.stringify(gitRoots.join(","))}`,
    `TRT_GIT_MUTATION_ROOTS=${JSON.stringify(gitMutationRoots.join(","))}`,
    "TRT_GIT_PUSH_ROOTS=",
    "TRT_MAX_FILE_BYTES=1048576",
    `TRT_ENABLE_WORKSPACE_WRITES=${profile === "workspace-write"}`,
    `TRT_ENABLE_FILESYSTEM_DELETE=${filesystemDelete}`,
    `TRT_ENABLE_GIT_MUTATIONS=${profile === "git-mutation"}`,
    "TRT_ENABLE_GIT_PUSH=false",
    `TRT_ENABLE_GITHUB_WRITES=${githubWrites}`,
    `GITHUB_OWNER=${JSON.stringify(owner)}`,
    "",
  ].join("\n");
  const temporary = path.join(path.dirname(target), `.trt-env-${process.pid}-${Date.now()}`);
  const backup = path.join(path.dirname(target), `.env.backup-${Date.now()}-${process.pid}`);
  const displaced = path.join(path.dirname(target), `.env.displaced-${process.pid}`);
  const file = await open(temporary, "wx", 0o600);
  try {
    await file.writeFile(content, "utf8");
    await file.sync();
  } finally {
    await file.close();
  }

  let movedExisting = false;
  try {
    if (exists) {
      await copyFile(target, backup, constants.COPYFILE_EXCL);
      await chmod(backup, 0o600);
      if (process.platform === "win32") {
        await rename(target, displaced);
        movedExisting = true;
      }
    }
    await rename(temporary, target);
    if (movedExisting) await rm(displaced, { force: true });
  } catch (error) {
    if (movedExisting) {
      await rm(target, { force: true });
      await rename(displaced, target).catch(() => {});
    }
    await rm(temporary, { force: true });
    await rm(backup, { force: true });
    throw error;
  }

  if (exists) stdout.write(`Saved the previous configuration as ${backup}.\n`);
  stdout.write(`Configured ${roots.length} workspace(s), ${profile} permissions, and ${transport} transport in ${target}.\n`);
  if (process.env.GITHUB_TOKEN) stdout.write("GITHUB_TOKEN is available in the setup environment and was not copied into the configuration.\n");
  else stdout.write("GitHub tools read GITHUB_TOKEN from the server process environment; setup never stores the token.\n");
  if (transport === "http") stdout.write("The HTTP bearer token was generated and saved privately in the configuration; it was not printed.\n");
  return true;
}

export async function runSetup() {
  const configuration = await promptValues();
  try {
    await writeConfig(configuration);
  } finally {
    configuration.prompt?.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runSetup().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Setup failed"}\n`);
    process.exitCode = 1;
  });
}

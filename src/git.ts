import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Config } from "./config.js";

const execFile = promisify(execFileCallback);
const safeGitConfig = [
  "-c", `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`,
  "-c", "core.fsmonitor=false",
  "-c", "core.pager=cat",
  "-c", "commit.gpgSign=false",
  "-c", "credential.helper=",
  "-c", "protocol.ext.allow=never",
];

function inside(root: string, target: string): boolean {
  return target === root || target.startsWith(root + path.sep);
}

export class GitOperations {
  constructor(private readonly config: Config) {}

  private processEnvironment(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    for (const key of [
      "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
      "GIT_COMMON_DIR", "GIT_CONFIG", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS", "GIT_EXTERNAL_DIFF",
      "GIT_ASKPASS", "SSH_ASKPASS",
    ]) delete env[key];
    for (const key of Object.keys(env)) {
      if (/^GIT_CONFIG_(?:KEY|VALUE)_\d+$/.test(key)) delete env[key];
    }
    Object.assign(env, {
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
      GIT_PAGER: "cat",
      PAGER: "cat",
      GIT_SSH_COMMAND: process.platform === "win32"
        ? "ssh -oBatchMode=yes -oStrictHostKeyChecking=yes"
        : "ssh -F /dev/null -oBatchMode=yes -oStrictHostKeyChecking=yes",
    });
    return env;
  }

  private async execute(repository: string, args: string[]) {
    return execFile("git", [...safeGitConfig, ...args], {
      cwd: repository,
      timeout: 30_000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      env: this.processEnvironment(),
    });
  }

  async repository(input: string): Promise<string> {
    if (!input || input.includes("\0")) throw new Error("Invalid repository path");
    const requested = path.resolve(input);
    let canonical: string;
    try {
      canonical = await fs.realpath(requested);
    } catch {
      throw new Error("Repository path does not exist or cannot be accessed");
    }
    const roots = await Promise.all(this.config.gitRoots.map(async (root) => {
      try { return await fs.realpath(root); } catch { throw new Error("A configured Git root does not exist or cannot be accessed"); }
    }));
    if (!roots.some((root) => inside(root, canonical))) throw new Error("Repository is outside configured Git roots");
    const top = (await this.runAt(canonical, ["rev-parse", "--show-toplevel"])).trim();
    const realTop = await fs.realpath(top);
    if (!roots.some((root) => inside(root, realTop))) throw new Error("Git repository resolves outside configured Git roots");
    return realTop;
  }

  async assertMutationAllowed(input: string, allowedRoots: string[]): Promise<void> {
    const repository = await this.repository(input);
    const readRoots = await Promise.all(this.config.gitRoots.map(async (root) => {
      try { return await fs.realpath(root); } catch { throw new Error("A configured Git root does not exist or cannot be accessed"); }
    }));
    const mutationRoots = await Promise.all(allowedRoots.map(async (root) => {
      try { return await fs.realpath(root); } catch { throw new Error("A configured Git mutation root does not exist or cannot be accessed"); }
    }));
    if (mutationRoots.some((root) => !readRoots.some((readRoot) => inside(readRoot, root)))) {
      throw new Error("A configured Git mutation root resolves outside configured Git roots");
    }
    if (!mutationRoots.some((root) => inside(root, repository))) {
      throw new Error("Git mutations are not authorized for this repository");
    }
  }

  private async runAt(repository: string, args: string[]): Promise<string> {
    try {
      const { stdout } = await this.execute(repository, args);
      return stdout;
    } catch {
      throw new Error("Git operation failed; check the repository state and Git configuration");
    }
  }

  async run(input: string, args: string[]): Promise<string> {
    return this.runAt(await this.repository(input), args);
  }

  async status(repository: string): Promise<string> { return this.run(repository, ["status", "--short", "--branch"]); }
  async diff(repository: string, staged: boolean): Promise<string> { return this.run(repository, staged ? ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--"] : ["diff", "--no-ext-diff", "--no-textconv", "--"]); }
  async log(repository: string, limit: number): Promise<string> { return this.run(repository, ["log", "-n", String(limit), "--oneline", "--decorate"]); }
  async branches(repository: string): Promise<string> { return this.run(repository, ["branch", "--list", "--all"]); }
  async info(repository: string): Promise<string> {
    const root = await this.repository(repository);
    const [branch, head, remoteOutput] = await Promise.all([
      this.runAt(root, ["branch", "--show-current"]),
      this.runAt(root, ["rev-parse", "HEAD"]),
      this.runAt(root, ["remote", "-v"]),
    ]);
    const remotes = remoteOutput.split(/\r?\n/).filter(Boolean).map((line) => {
      const match = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line);
      if (!match) return "";
      return `${match[1]} ${this.redactRemoteUrl(match[2]!)} (${match[3]})`;
    }).filter(Boolean);
    return JSON.stringify({ root, branch: branch.trim(), head: head.trim(), remotes });
  }
  async changedFiles(repository: string): Promise<string> { return this.run(repository, ["status", "--short", "--"]); }

  async stage(repository: string, files: string[]): Promise<string> {
    if (files.length === 0) throw new Error("Provide one or more explicit repository-relative paths to stage");
    const root = await this.repository(repository);
    for (const file of files) {
      if (!file || file.includes("\0") || path.isAbsolute(file) || path.normalize(file) === "." || path.normalize(file).split(path.sep).includes("..")) {
        throw new Error("Staging paths must be repository-relative and must not traverse parent directories");
      }
      const target = path.resolve(root, file);
      if (!inside(root, target)) throw new Error("Staging path is outside the repository");
      const attributes = (await this.runAt(root, ["check-attr", "filter", "--", file])).trim();
      if (!attributes.endsWith(": filter: unspecified") && !attributes.endsWith(": filter: unset")) {
        throw new Error("Staging files with configured Git filters is not permitted");
      }
      try {
        if ((await fs.stat(target)).isDirectory()) throw new Error("Stage individual files; directory staging is not supported");
      } catch (error) {
        if (error instanceof Error && error.message === "Stage individual files; directory staging is not supported") throw error;
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    for (const file of files) await this.runAt(root, ["add", "--", file]);
    return this.runAt(root, ["status", "--short"]);
  }

  async unstage(repository: string, files: string[]): Promise<string> {
    if (files.length === 0) throw new Error("Provide one or more explicit repository-relative paths to unstage");
    const root = await this.repository(repository);
    for (const file of files) {
      if (!file || file.includes("\0") || path.isAbsolute(file) || path.normalize(file) === "." || path.normalize(file).split(path.sep).includes("..")) {
        throw new Error("Unstaging paths must be repository-relative and must not traverse parent directories");
      }
    }
    for (const file of files) {
      let existsInHead = false;
      try {
        await this.execute(root, ["cat-file", "-e", `HEAD:${file}`]);
        existsInHead = true;
      } catch (error) {
        const code: unknown = (error as NodeJS.ErrnoException).code;
        if (code !== 1 && code !== 128) throw new Error("Unable to inspect the repository HEAD", { cause: error });
      }
      if (existsInHead) await this.runAt(root, ["restore", "--staged", "--source=HEAD", "--", file]);
      else await this.runAt(root, ["rm", "--cached", "--ignore-unmatch", "--", file]);
    }
    return this.runAt(root, ["status", "--short"]);
  }

  async stagedHash(repository: string): Promise<string> {
    const stagedDiff = await this.run(repository, ["diff", "--cached", "--binary", "--no-ext-diff", "--no-textconv", "--"]);
    return createHash("sha256").update(stagedDiff).digest("hex");
  }

  async commit(repository: string, message: string, expectedStagedHash: string): Promise<string> {
    if (!message.trim() || message.includes("\0")) throw new Error("Commit message must be non-empty and valid");
    if (!/^[a-f0-9]{64}$/.test(expectedStagedHash)) throw new Error("Provide the displayed staged-change SHA-256 before committing");
    if (await this.stagedHash(repository) !== expectedStagedHash) throw new Error("Staged changes changed after review; inspect the diff and try again");
    const root = await this.repository(repository);
    return this.runAt(root, ["-c", `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`, "commit", "--no-verify", "-m", message]);
  }

  async createBranch(repository: string, branch: string, switchTo: boolean): Promise<string> {
    await this.validateBranch(repository, branch);
    return this.run(repository, switchTo ? ["switch", "-c", branch] : ["branch", branch]);
  }

  async switchBranch(repository: string, branch: string): Promise<string> {
    await this.validateBranch(repository, branch);
    return this.run(repository, ["switch", branch]);
  }

  async validateBranch(repository: string, branch: string): Promise<void> {
    if (!branch || branch.startsWith("-") || branch.startsWith("+") || branch.includes("\0")) throw new Error("Invalid branch name");
    await this.run(repository, ["check-ref-format", "--branch", branch]);
  }

  async fetch(repository: string, remote: string): Promise<string> {
    this.validateRemoteName(remote);
    const root = await this.repository(repository);
    await this.validateRemoteUrl(root, remote, false);
    return this.runAt(root, ["fetch", "--upload-pack=git-upload-pack", "--", remote]);
  }

  async pull(repository: string, remote: string, branch: string): Promise<string> {
    this.validateRemoteName(remote);
    await this.validateBranch(repository, branch);
    const root = await this.repository(repository);
    await this.validateRemoteUrl(root, remote, false);
    const dirty = (await this.runAt(root, ["status", "--porcelain"])).trim();
    if (dirty) throw new Error("Pull refused because the working tree has uncommitted changes");
    return this.runAt(root, ["pull", "--ff-only", "--upload-pack=git-upload-pack", remote, branch]);
  }

  async push(repository: string, remote: string, branch: string, expectedHead: string): Promise<string> {
    this.validateRemoteName(remote);
    await this.validateBranch(repository, branch);
    if (!/^[a-f0-9]{40,64}$/.test(expectedHead)) throw new Error("Provide the displayed HEAD commit SHA before pushing");
    const root = await this.repository(repository);
    await this.validateRemoteUrl(root, remote, true);
    const head = (await this.runAt(root, ["rev-parse", "HEAD"])).trim();
    if (head !== expectedHead) throw new Error("HEAD changed after review; inspect repository status and try again");
    return this.runAt(root, ["push", "--receive-pack=git-receive-pack", "--no-verify", remote, branch]);
  }

  private validateRemoteName(remote: string): void {
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(remote) || remote.includes("..") || remote.includes("//") || remote.endsWith("/")) {
      throw new Error("Invalid Git remote name");
    }
  }

  private async validateRemoteUrl(repository: string, remote: string, push: boolean): Promise<void> {
    const args = ["remote", "get-url", ...(push ? ["--push"] : []), "--all", remote];
    const urls = (await this.runAt(repository, args)).split(/\r?\n/).filter(Boolean);
    if (!urls.length || urls.some((value) => !this.isSafeRemoteUrl(value))) {
      throw new Error("Git remote URL must use HTTPS or SSH without embedded credentials; custom protocols are disabled");
    }
  }

  private isSafeRemoteUrl(value: string): boolean {
    try {
      const parsed = new URL(value);
      return (parsed.protocol === "https:" || parsed.protocol === "ssh:") &&
        parsed.hostname.length > 0 && parsed.password.length === 0 && parsed.search.length === 0 && parsed.hash.length === 0;
    } catch {
      return /^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9.-]+:[A-Za-z0-9._/-]+$/.test(value) &&
        !value.split(":").at(-1)!.split("/").includes("..");
    }
  }

  private redactRemoteUrl(value: string): string {
    try {
      const parsed = new URL(value);
      return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    } catch {
      return value.replace(/^([^@]+)@/, "[REDACTED]@");
    }
  }
}

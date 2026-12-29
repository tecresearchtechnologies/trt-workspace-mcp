import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Config } from "./config.js";

const execFile = promisify(execFileCallback);

function inside(root: string, target: string): boolean {
  return target === root || target.startsWith(root + path.sep);
}

export class GitOperations {
  constructor(private readonly config: Config) {}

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

  private async runAt(repository: string, args: string[]): Promise<string> {
    try {
      const { stdout } = await execFile("git", args, { cwd: repository, timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
      return stdout;
    } catch {
      throw new Error("Git operation failed; check the repository state and Git configuration");
    }
  }

  async run(input: string, args: string[]): Promise<string> {
    return this.runAt(await this.repository(input), args);
  }

  async status(repository: string): Promise<string> { return this.run(repository, ["status", "--short", "--branch"]); }
  async diff(repository: string, staged: boolean): Promise<string> { return this.run(repository, staged ? ["diff", "--cached", "--"] : ["diff", "--"]); }
  async log(repository: string, limit: number): Promise<string> { return this.run(repository, ["log", "-n", String(limit), "--oneline", "--decorate"]); }
  async branches(repository: string): Promise<string> { return this.run(repository, ["branch", "--list", "--all"]); }
  async info(repository: string): Promise<string> {
    const root = await this.repository(repository);
    const [branch, head, remote] = await Promise.all([
      this.runAt(root, ["branch", "--show-current"]),
      this.runAt(root, ["rev-parse", "HEAD"]),
      this.runAt(root, ["remote", "-v"]),
    ]);
    return JSON.stringify({ root, branch: branch.trim(), head: head.trim(), remotes: remote.trim() });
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
        await execFile("git", ["cat-file", "-e", `HEAD:${file}`], { cwd: root, timeout: 30_000, windowsHide: true });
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
    const stagedDiff = await this.run(repository, ["diff", "--cached", "--binary", "--"]);
    return createHash("sha256").update(stagedDiff).digest("hex");
  }

  async commit(repository: string, message: string, expectedStagedHash: string): Promise<string> {
    if (!message.trim() || message.includes("\0")) throw new Error("Commit message must be non-empty and valid");
    if (!/^[a-f0-9]{64}$/.test(expectedStagedHash)) throw new Error("Provide the displayed staged-change SHA-256 before committing");
    if (await this.stagedHash(repository) !== expectedStagedHash) throw new Error("Staged changes changed after review; inspect the diff and try again");
    const root = await this.repository(repository);
    return this.runAt(root, ["commit", "-m", message]);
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
    if (!branch || branch.startsWith("-") || branch.includes("\0")) throw new Error("Invalid branch name");
    await this.run(repository, ["check-ref-format", "--branch", branch]);
  }

  async fetch(repository: string, remote: string): Promise<string> {
    if (!remote || remote.startsWith("-") || remote.includes("\0")) throw new Error("Invalid Git remote name");
    return this.run(repository, ["fetch", "--", remote]);
  }

  async pull(repository: string, remote: string, branch: string): Promise<string> {
    if (!remote || remote.startsWith("-") || remote.includes("\0")) throw new Error("Invalid Git remote name");
    await this.validateBranch(repository, branch);
    const root = await this.repository(repository);
    const dirty = (await this.runAt(root, ["status", "--porcelain"])).trim();
    if (dirty) throw new Error("Pull refused because the working tree has uncommitted changes");
    return this.runAt(root, ["pull", "--ff-only", remote, branch]);
  }

  async push(repository: string, remote: string, branch: string, expectedHead: string): Promise<string> {
    if (!remote || remote.startsWith("-") || remote.includes("\0")) throw new Error("Invalid Git remote name");
    await this.validateBranch(repository, branch);
    if (!/^[a-f0-9]{40,64}$/.test(expectedHead)) throw new Error("Provide the displayed HEAD commit SHA before pushing");
    const root = await this.repository(repository);
    const head = (await this.runAt(root, ["rev-parse", "HEAD"])).trim();
    if (head !== expectedHead) throw new Error("HEAD changed after review; inspect repository status and try again");
    return this.runAt(root, ["push", remote, branch]);
  }
}

import type { Config } from "./config.js";
import { requireGitHubToken } from "./policy.js";
import { inflateRawSync } from "node:zlib";

const maxLogArchiveBytes = 10 * 1024 * 1024;
const maxExpandedLogBytes = 16 * 1024 * 1024;
const maxLogResponseBytes = 1 * 1024 * 1024;

async function readLimited(response: Response, limit: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error("GitHub workflow log archive exceeds the download limit");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

function extractZipLogs(archive: Buffer): string {
  let end = -1;
  const searchStart = Math.max(0, archive.length - 65_557);
  for (let offset = archive.length - 22; offset >= searchStart; offset--) {
    if (archive.readUInt32LE(offset) === 0x06054b50) { end = offset; break; }
  }
  if (end < 0) throw new Error("GitHub workflow log response is not a supported ZIP archive");
  const count = archive.readUInt16LE(end + 10);
  const directorySize = archive.readUInt32LE(end + 12);
  let cursor = archive.readUInt32LE(end + 16);
  if (count === 0xffff || directorySize === 0xffffffff || cursor === 0xffffffff || count > 200 || cursor + directorySize > archive.length) {
    throw new Error("GitHub workflow log archive has unsupported ZIP metadata");
  }

  const logs: string[] = [];
  let expanded = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > archive.length || archive.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("GitHub workflow log archive is malformed");
    }
    const method = archive.readUInt16LE(cursor + 10);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const expandedSize = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const name = archive.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    expanded += expandedSize;
    if (expanded > maxExpandedLogBytes || expandedSize > maxExpandedLogBytes || compressedSize > maxLogArchiveBytes ||
      localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error("GitHub workflow log archive exceeds extraction limits or is malformed");
    }
    if (method !== 0 && method !== 8) throw new Error("GitHub workflow log archive uses an unsupported compression method");
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > archive.length) throw new Error("GitHub workflow log archive is truncated");
    const compressed = archive.subarray(dataStart, dataEnd);
    const data = method === 0
      ? Buffer.from(compressed)
      : inflateRawSync(compressed, { maxOutputLength: Math.min(maxExpandedLogBytes, expandedSize + 1) });
    if (data.length !== expandedSize) throw new Error("GitHub workflow log archive has inconsistent file sizes");
    if (name.toLowerCase().endsWith(".txt") && data.length > 0) logs.push(`--- ${name} ---\n${data.toString("utf8")}`);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (!logs.length) throw new Error("No readable text logs were present in the GitHub archive");
  return logs.join("\n").slice(0, maxLogResponseBytes);
}

export class GitHubApi {
  constructor(private readonly config: Config) {}

  private async request<T>(method: string, apiPath: string, body?: unknown): Promise<T> {
    requireGitHubToken(this.config.githubToken);
    const response = await fetch(`https://api.github.com${apiPath}`, {
      method,
      headers: {
        authorization: `Bearer ${this.config.githubToken}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const requestId = response.headers.get("x-github-request-id");
      let message = `GitHub API returned HTTP ${response.status}`;
      try {
        const payload = await response.json() as { message?: unknown };
        if (typeof payload.message === "string") message += `: ${payload.message.slice(0, 240)}`;
      } catch { /* Response body is not required for a useful error. */ }
      if (requestId) message += ` (request ${requestId})`;
      const retryAfter = response.headers.get("retry-after");
      const rateLimitReset = response.headers.get("x-ratelimit-reset");
      if (retryAfter) message += `; retry after ${retryAfter} seconds`;
      else if (response.headers.get("x-ratelimit-remaining") === "0" && rateLimitReset) {
        message += `; rate limit resets at ${new Date(Number(rateLimitReset) * 1000).toISOString()}`;
      }
      throw new Error(message.replaceAll(this.config.githubToken, "[REDACTED]"));
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }

  private repo(owner: string, repository: string): string {
    this.validateOwner(owner);
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/.test(repository)) {
      throw new Error("Invalid GitHub owner or repository name");
    }
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`;
  }

  private validateOwner(owner: string): void {
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner)) {
      throw new Error("Invalid GitHub owner or repository name");
    }
  }

  private filePath(file: string): string {
    if (!file || file.includes("\0") || file.startsWith("/") || file.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new Error("Invalid repository file path");
    }
    return file.split("/").map(encodeURIComponent).join("/");
  }

  async listRepositories(owner: string): Promise<unknown> {
    if (!owner) return this.request("GET", "/user/repos?per_page=100&sort=updated");
    this.validateOwner(owner);
    const orgPath = `/orgs/${encodeURIComponent(owner)}/repos?per_page=100&sort=updated`;
    try {
      return await this.request("GET", orgPath);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("GitHub API returned HTTP 404")) throw error;
      return this.request("GET", `/users/${encodeURIComponent(owner)}/repos?per_page=100&sort=updated`);
    }
  }

  async authenticatedUser(): Promise<{ id: number; login: string }> {
    return this.request("GET", "/user");
  }

  async repository(owner: string, repository: string): Promise<unknown> {
    return this.request("GET", this.repo(owner, repository));
  }

  async createRepository(name: string, description: string, isPrivate: boolean, owner: string): Promise<unknown> {
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/.test(name)) throw new Error("Invalid repository name");
    if (owner) this.validateOwner(owner);
    return this.request("POST", owner ? `/orgs/${encodeURIComponent(owner)}/repos` : "/user/repos", { name, description, private: isPrivate });
  }

  async readFile(owner: string, repository: string, file: string, ref?: string): Promise<unknown> {
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
    const result = await this.request<{ type?: string; content?: string; encoding?: string; name?: string; path?: string; sha?: string; size?: number }>(
      "GET", `${this.repo(owner, repository)}/contents/${this.filePath(file)}${query}`,
    );
    if (result.type !== "file" || result.encoding !== "base64" || typeof result.content !== "string") return result;
    if ((result.size ?? 0) > 1_048_576) throw new Error("GitHub file exceeds the 1 MiB read limit");
    const bytes = Buffer.from(result.content.replace(/\s/g, ""), "base64");
    if (bytes.length > 1_048_576) throw new Error("GitHub file exceeds the 1 MiB read limit");
    const decoded = bytes.toString("utf8");
    const isText = !decoded.includes("\uFFFD");
    return {
      name: result.name,
      path: result.path,
      sha: result.sha,
      size: result.size,
      encoding: isText ? "utf-8" : "base64",
      content: isText ? decoded : bytes.toString("base64"),
    };
  }

  async writeFile(owner: string, repository: string, file: string, message: string, content: string, branch: string, sha?: string): Promise<unknown> {
    const encodedContent = Buffer.from(content, "utf8").toString("base64");
    return this.request("PUT", `${this.repo(owner, repository)}/contents/${this.filePath(file)}`, {
      message, content: encodedContent, branch, ...(sha ? { sha } : {}),
    });
  }

  async createBranch(owner: string, repository: string, name: string, fromBranch: string): Promise<unknown> {
    const validBranch = (branch: string) => /^[A-Za-z0-9._/-]+$/.test(branch) &&
      !branch.startsWith("/") && !branch.endsWith("/") && !branch.includes("..") && !branch.includes("//") &&
      !branch.split("/").some((part) => part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock"));
    if (!validBranch(name) || name.startsWith("refs/") || !validBranch(fromBranch)) throw new Error("Invalid branch name");
    const base = await this.request<{ object: { sha: string } }>(
      "GET", `${this.repo(owner, repository)}/git/ref/heads/${encodeURIComponent(fromBranch)}`,
    );
    return this.request("POST", `${this.repo(owner, repository)}/git/refs`, {
      ref: `refs/heads/${name}`, sha: base.object.sha,
    });
  }

  async createPullRequest(owner: string, repository: string, title: string, head: string, base: string, body: string): Promise<unknown> {
    if (!title.trim() || !head.trim() || !base.trim()) throw new Error("Pull request title, head, and base are required");
    return this.request("POST", `${this.repo(owner, repository)}/pulls`, { title, head, base, body });
  }
  async pullRequests(owner: string, repository: string, state: string): Promise<unknown> {
    return this.request("GET", `${this.repo(owner, repository)}/pulls?state=${encodeURIComponent(state)}&per_page=100`);
  }
  async pullRequest(owner: string, repository: string, number: number): Promise<unknown> {
    return this.request("GET", `${this.repo(owner, repository)}/pulls/${number}`);
  }
  async mergePullRequest(owner: string, repository: string, number: number, method: string, commitTitle?: string, commitMessage?: string): Promise<unknown> {
    if (!Number.isSafeInteger(number) || number < 1) throw new Error("Pull request number must be positive");
    if (!["merge", "squash", "rebase"].includes(method)) throw new Error("Unsupported pull request merge method");
    const result = await this.request<{ merged?: boolean; message?: string }>(
      "PUT", `${this.repo(owner, repository)}/pulls/${number}/merge`,
      {
        merge_method: method,
        ...(commitTitle ? { commit_title: commitTitle } : {}),
        ...(commitMessage ? { commit_message: commitMessage } : {}),
      },
    );
    if (result?.merged !== true) throw new Error("GitHub did not confirm that the pull request was merged");
    return result;
  }
  async reviewPullRequest(owner: string, repository: string, number: number, event: string, body: string): Promise<unknown> {
    return this.request("POST", `${this.repo(owner, repository)}/pulls/${number}/reviews`, { event, body });
  }
  async issues(owner: string, repository: string, state: string): Promise<unknown> {
    return this.request("GET", `${this.repo(owner, repository)}/issues?state=${encodeURIComponent(state)}&per_page=100`);
  }
  async createIssue(owner: string, repository: string, title: string, body: string): Promise<unknown> {
    return this.request("POST", `${this.repo(owner, repository)}/issues`, { title, body });
  }
  async updateIssue(owner: string, repository: string, number: number, title?: string, body?: string, state?: string): Promise<unknown> {
    return this.request("PATCH", `${this.repo(owner, repository)}/issues/${number}`, {
      ...(title === undefined ? {} : { title }), ...(body === undefined ? {} : { body }), ...(state === undefined ? {} : { state }),
    });
  }
  async workflowRuns(owner: string, repository: string): Promise<unknown> {
    return this.request("GET", `${this.repo(owner, repository)}/actions/runs?per_page=100`);
  }
  async workflows(owner: string, repository: string): Promise<unknown> {
    return this.request("GET", `${this.repo(owner, repository)}/actions/workflows?per_page=100`);
  }
  async branches(owner: string, repository: string): Promise<unknown> {
    return this.request("GET", `${this.repo(owner, repository)}/branches?per_page=100`);
  }
  async contents(owner: string, repository: string, directory: string, ref?: string): Promise<unknown> {
    const subpath = directory ? `/${this.filePath(directory)}` : "";
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
    return this.request("GET", `${this.repo(owner, repository)}/contents${subpath}${query}`);
  }
  async commit(owner: string, repository: string, sha: string): Promise<unknown> {
    if (!/^[a-f0-9]{7,64}$/i.test(sha)) throw new Error("Invalid commit SHA");
    return this.request("GET", `${this.repo(owner, repository)}/commits/${encodeURIComponent(sha)}`);
  }
  async workflowLogs(owner: string, repository: string, runId: number): Promise<string> {
    requireGitHubToken(this.config.githubToken);
    const response = await fetch(`https://api.github.com${this.repo(owner, repository)}/actions/runs/${runId}/logs`, {
      headers: {
        authorization: `Bearer ${this.config.githubToken}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const requestId = response.headers.get("x-github-request-id");
      throw new Error(`GitHub workflow logs returned HTTP ${response.status}${requestId ? ` (request ${requestId})` : ""}`);
    }
    return extractZipLogs(await readLimited(response, maxLogArchiveBytes))
      .replaceAll(this.config.githubToken, "[REDACTED]");
  }
  async releases(owner: string, repository: string): Promise<unknown> {
    return this.request("GET", `${this.repo(owner, repository)}/releases?per_page=100`);
  }
  async createRelease(
    owner: string,
    repository: string,
    tagName: string,
    name: string,
    body: string,
    targetCommitish: string,
    draft: boolean,
    prerelease: boolean,
  ): Promise<unknown> {
    if (!/^[A-Za-z0-9._/-]+$/.test(tagName) || tagName.includes("..") || tagName.startsWith("/") || tagName.endsWith("/")) {
      throw new Error("Invalid release tag name");
    }
    if (!name.trim()) throw new Error("Release name is required");
    return this.request("POST", `${this.repo(owner, repository)}/releases`, {
      tag_name: tagName, name, body, target_commitish: targetCommitish, draft, prerelease,
    });
  }
  async tags(owner: string, repository: string): Promise<unknown> {
    return this.request("GET", `${this.repo(owner, repository)}/tags?per_page=100`);
  }
}

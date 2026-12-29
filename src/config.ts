import path from "node:path";

export interface Config {
  transport: "stdio" | "http";
  workspaceRoots: string[];
  workspaceWriteRoots: string[];
  workspaceDeleteRoots: string[];
  gitRoots: string[];
  gitMutationRoots: string[];
  gitPushRoots: string[];
  maxFileBytes: number;
  workspaceWrites: boolean;
  filesystemDelete: boolean;
  gitMutations: boolean;
  gitPush: boolean;
  githubWrites: boolean;
  httpHost: string;
  httpPort: number;
  allowNonLoopbackBind: boolean;
  httpBearerToken: string;
  httpAllowedOrigins: Set<string>;
  githubToken: string;
  githubOwner: string;
}

function roots(value: string | undefined, fallback: string[]): string[] {
  const parsed = (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  return [...new Set((parsed.length ? parsed : fallback).map((item) => path.resolve(item)))];
}

function enabled(value: string | undefined): boolean {
  if (value === undefined || value === "" || value === "false") return false;
  if (value !== "true") throw new Error("Permission settings must be exactly 'true' or 'false'");
  return true;
}

function within(root: string, target: string): boolean {
  return target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}

function assertSubset(childRoots: string[], parentRoots: string[], name: string): void {
  if (childRoots.some((child) => !parentRoots.some((parent) => within(parent, child)))) {
    throw new Error(`${name} must be contained within its corresponding read-only roots`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const workspaceRoots = roots(env.TRT_WORKSPACE_ROOTS, [process.cwd()]);
  const workspaceWriteRoots = roots(env.TRT_WORKSPACE_WRITE_ROOTS, []);
  const workspaceDeleteRoots = roots(env.TRT_WORKSPACE_DELETE_ROOTS, []);
  const gitRoots = roots(env.TRT_GIT_ROOTS, workspaceRoots);
  const gitMutationRoots = roots(env.TRT_GIT_MUTATION_ROOTS, []);
  const gitPushRoots = roots(env.TRT_GIT_PUSH_ROOTS, []);
  assertSubset(workspaceWriteRoots, workspaceRoots, "TRT_WORKSPACE_WRITE_ROOTS");
  assertSubset(workspaceDeleteRoots, workspaceRoots, "TRT_WORKSPACE_DELETE_ROOTS");
  assertSubset(gitMutationRoots, gitRoots, "TRT_GIT_MUTATION_ROOTS");
  assertSubset(gitPushRoots, gitMutationRoots, "TRT_GIT_PUSH_ROOTS");
  const maxFileBytes = Number(env.TRT_MAX_FILE_BYTES ?? 1_048_576);
  const httpPort = Number(env.TRT_HTTP_PORT ?? 8787);
  const transport = env.TRT_TRANSPORT ?? "stdio";
  const httpHost = env.TRT_HTTP_HOST ?? "127.0.0.1";
  const allowNonLoopbackBind = enabled(env.TRT_ALLOW_NON_LOOPBACK_BIND);

  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1) throw new Error("TRT_MAX_FILE_BYTES must be a positive integer");
  if (!Number.isInteger(httpPort) || httpPort < 1024 || httpPort > 65535) throw new Error("TRT_HTTP_PORT must be between 1024 and 65535");
  if (transport !== "stdio" && transport !== "http") throw new Error("TRT_TRANSPORT must be 'stdio' or 'http'");
  if (!["127.0.0.1", "::1", "localhost"].includes(httpHost) &&
    !(httpHost === "0.0.0.0" && allowNonLoopbackBind)) {
    throw new Error("TRT_HTTP_HOST must be loopback unless 0.0.0.0 is explicitly enabled for a container behind loopback-only port publishing");
  }
  const httpBearerToken = env.TRT_HTTP_BEARER_TOKEN ?? "";
  if (transport === "http" && httpBearerToken.length < 32) throw new Error("TRT_HTTP_BEARER_TOKEN must contain at least 32 characters in HTTP mode");

  return {
    transport,
    workspaceRoots,
    workspaceWriteRoots,
    workspaceDeleteRoots,
    gitRoots,
    gitMutationRoots,
    gitPushRoots,
    maxFileBytes,
    workspaceWrites: enabled(env.TRT_ENABLE_WORKSPACE_WRITES),
    filesystemDelete: enabled(env.TRT_ENABLE_FILESYSTEM_DELETE),
    gitMutations: enabled(env.TRT_ENABLE_GIT_MUTATIONS),
    gitPush: enabled(env.TRT_ENABLE_GIT_PUSH),
    githubWrites: enabled(env.TRT_ENABLE_GITHUB_WRITES),
    httpHost,
    httpPort,
    allowNonLoopbackBind,
    httpBearerToken,
    httpAllowedOrigins: new Set((env.TRT_HTTP_ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim()).filter(Boolean)),
    githubToken: env.GITHUB_TOKEN ?? "",
    githubOwner: env.GITHUB_OWNER ?? "",
  };
}

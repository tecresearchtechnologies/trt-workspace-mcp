import path from "node:path";

export interface Config {
  transport: "stdio" | "http";
  workspaceRoots: string[];
  gitRoots: string[];
  maxFileBytes: number;
  workspaceWrites: boolean;
  gitMutations: boolean;
  gitPush: boolean;
  githubWrites: boolean;
  httpHost: string;
  httpPort: number;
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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const workspaceRoots = roots(env.TRT_WORKSPACE_ROOTS, [process.cwd()]);
  const gitRoots = roots(env.TRT_GIT_ROOTS, workspaceRoots);
  const maxFileBytes = Number(env.TRT_MAX_FILE_BYTES ?? 1_048_576);
  const httpPort = Number(env.TRT_HTTP_PORT ?? 8787);
  const transport = env.TRT_TRANSPORT ?? "stdio";
  const httpHost = env.TRT_HTTP_HOST ?? "127.0.0.1";

  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1) throw new Error("TRT_MAX_FILE_BYTES must be a positive integer");
  if (!Number.isInteger(httpPort) || httpPort < 1024 || httpPort > 65535) throw new Error("TRT_HTTP_PORT must be between 1024 and 65535");
  if (transport !== "stdio" && transport !== "http") throw new Error("TRT_TRANSPORT must be 'stdio' or 'http'");
  if (!["127.0.0.1", "::1", "localhost"].includes(httpHost)) throw new Error("TRT_HTTP_HOST must be loopback; expose the service through a TLS reverse proxy");
  const httpBearerToken = env.TRT_HTTP_BEARER_TOKEN ?? "";
  if (transport === "http" && httpBearerToken.length < 32) throw new Error("TRT_HTTP_BEARER_TOKEN must contain at least 32 characters in HTTP mode");

  return {
    transport,
    workspaceRoots,
    gitRoots,
    maxFileBytes,
    workspaceWrites: enabled(env.TRT_ENABLE_WORKSPACE_WRITES),
    gitMutations: enabled(env.TRT_ENABLE_GIT_MUTATIONS),
    gitPush: enabled(env.TRT_ENABLE_GIT_PUSH),
    githubWrites: enabled(env.TRT_ENABLE_GITHUB_WRITES),
    httpHost,
    httpPort,
    httpBearerToken,
    httpAllowedOrigins: new Set((env.TRT_HTTP_ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim()).filter(Boolean)),
    githubToken: env.GITHUB_TOKEN ?? "",
    githubOwner: env.GITHUB_OWNER ?? "",
  };
}

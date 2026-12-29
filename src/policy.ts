export function requireApproval(approved: boolean, enabled: boolean, capability: string): void {
  if (!enabled) throw new Error(`${capability} is disabled by server policy`);
  if (!approved) throw new Error(`${capability} requires explicit approval; pass approved=true after reviewing the operation`);
}

export function requireGitHubToken(token: string): void {
  if (!token) throw new Error("GitHub access is not configured; set GITHUB_TOKEN");
}

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Config } from "./config.js";
import { loadConfig } from "./config.js";
import { audit } from "./audit.js";
import { WorkspaceFilesystem } from "./filesystem.js";
import { GitOperations } from "./git.js";
import { GitHubApi } from "./github.js";
import { requireApproval } from "./policy.js";

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] };
}

export function registerWorkspaceTools(server: McpServer, config: Config = loadConfig()): void {
  const filesystem = new WorkspaceFilesystem(config);
  const git = new GitOperations(config);
  const github = new GitHubApi(config);
  const approval = (approved: boolean, enabled: boolean, capability: string) => requireApproval(approved, enabled, capability);
  const gitMutationApproval = async (repository: string, approved: boolean, capability = "Git mutations") => {
    approval(approved, config.gitMutations, capability);
    await git.assertMutationAllowed(repository, config.gitMutationRoots);
  };
  const gitPushApproval = async (repository: string, approved: boolean) => {
    approval(approved, config.gitMutations, "Git mutations");
    approval(approved, config.gitPush, "Git pushes");
    await git.assertMutationAllowed(repository, config.gitMutationRoots);
    await git.assertMutationAllowed(repository, config.gitPushRoots);
  };

  server.tool("filesystem_list", "List entries in a configured workspace directory; read-only.", { path: z.string().default(".") }, async ({ path }) => text(await filesystem.list(path)));
  server.tool("filesystem_read", "Read a UTF-8 file inside a configured workspace, subject to the file-size limit; read-only.", { path: z.string() }, async ({ path }) => text(await filesystem.read(path)));
  server.tool("filesystem_read_multiple_files", "Read several UTF-8 files inside configured workspaces; read-only.", { paths: z.array(z.string()).min(1).max(50) }, async ({ paths }) => text(await Promise.all(paths.map(async (file) => ({ path: file, content: await filesystem.read(file) })))));
  server.tool("filesystem_write", "Create or replace a workspace file. Requires workspace-write policy, an allowed write root, and approved=true.", { path: z.string(), content: z.string(), approved: z.boolean() }, async ({ path, content, approved }) => {
    approval(approved, config.workspaceWrites, "Workspace writes");
    const bytes = await filesystem.write(path, content); audit("filesystem.write", { bytes }); return text({ written: true, bytes });
  });
  server.tool("filesystem_create_directory", "Create a directory in a configured workspace. Requires workspace-write policy and approved=true.", { path: z.string(), approved: z.boolean() }, async ({ path, approved }) => {
    approval(approved, config.workspaceWrites, "Workspace writes"); await filesystem.createDirectory(path); audit("filesystem.mkdir"); return text({ created: true });
  });
  server.tool("filesystem_move", "Move or rename an item within configured workspaces without overwriting an existing destination. Requires workspace-write policy and approved=true.", { source: z.string(), destination: z.string(), approved: z.boolean() }, async ({ source, destination, approved }) => {
    approval(approved, config.workspaceWrites, "Workspace writes"); await filesystem.move(source, destination); audit("filesystem.move"); return text({ moved: true });
  });
  server.tool("filesystem_delete", "Permanently delete one regular workspace file. Directories and symlinks are refused. Requires deletion policy, an allowed delete root, and approved=true.", { path: z.string(), approved: z.boolean() }, async ({ path, approved }) => {
    approval(approved, config.filesystemDelete, "Filesystem deletion"); await filesystem.delete(path); audit("filesystem.delete"); return text({ deleted: true });
  });
  server.tool("filesystem_search", "Search text contents under a workspace directory; symlinks are not traversed and scan/file-size limits are reported.", { path: z.string().default("."), query: z.string().min(1), max_results: z.number().int().min(1).max(500).default(100) }, async ({ path, query, max_results }) => text(await filesystem.search(path, query, max_results)));
  server.tool("filesystem_stat", "Get basic metadata for an item inside a configured workspace; read-only.", { path: z.string() }, async ({ path }) => text(await filesystem.metadata(path)));
  server.tool("filesystem_edit", "Replace one exact, unique text occurrence in a workspace file. Requires workspace-write policy, an allowed write root, and approved=true.", { path: z.string(), old_text: z.string(), new_text: z.string(), approved: z.boolean() }, async ({ path, old_text, new_text, approved }) => {
    approval(approved, config.workspaceWrites, "Workspace writes"); await filesystem.edit(path, old_text, new_text); audit("filesystem.edit"); return text({ edited: true });
  });

  server.tool("git_status", "Show status for a repository inside a configured Git root; read-only.", { repository: z.string() }, async ({ repository }) => text(await git.status(repository)));
  server.tool("git_diff", "Show unstaged or staged diff for a configured repository; read-only.", { repository: z.string(), staged: z.boolean().default(false) }, async ({ repository, staged }) => text(await git.diff(repository, staged)));
  server.tool("git_log", "Show recent commits for a configured repository; read-only.", { repository: z.string(), limit: z.number().int().min(1).max(100).default(10) }, async ({ repository, limit }) => text(await git.log(repository, limit)));
  server.tool("git_branch_list", "List local and remote branches; read-only.", { repository: z.string() }, async ({ repository }) => text(await git.branches(repository)));
  server.tool("git_branch_create", "Create a Git branch, optionally switching to it. Requires Git-mutation policy, an allowed mutation root, and approved=true.", { repository: z.string(), branch: z.string(), switch_to: z.boolean().default(false), approved: z.boolean() }, async ({ repository, branch, switch_to, approved }) => {
    await gitMutationApproval(repository, approved); const result = await git.createBranch(repository, branch, switch_to); audit("git.create_branch"); return text(result);
  });
  server.tool("git_switch_branch", "Switch branches; Git refuses when local changes would be overwritten. Requires Git-mutation policy and approved=true.", { repository: z.string(), branch: z.string(), approved: z.boolean() }, async ({ repository, branch, approved }) => {
    await gitMutationApproval(repository, approved); const result = await git.switchBranch(repository, branch); audit("git.switch_branch"); return text(result);
  });
  server.tool("git_stage", "Stage only the explicitly listed repository-relative files. Requires Git-mutation policy, an allowed mutation root, and approved=true.", { repository: z.string(), files: z.array(z.string()).min(1).max(100), approved: z.boolean() }, async ({ repository, files, approved }) => {
    await gitMutationApproval(repository, approved); const result = await git.stage(repository, files); audit("git.stage", { count: files.length }); return text(result);
  });
  server.tool("git_unstage", "Unstage only the explicitly listed repository-relative paths; working-tree contents are retained. Requires Git-mutation policy, an allowed mutation root, and approved=true.", { repository: z.string(), files: z.array(z.string()).min(1).max(100), approved: z.boolean() }, async ({ repository, files, approved }) => {
    await gitMutationApproval(repository, approved); const result = await git.unstage(repository, files); audit("git.unstage", { count: files.length }); return text(result);
  });
  server.tool("git_staged_change_hash", "Return the SHA-256 of the current staged diff. Review git_diff(staged=true) before authorizing a commit.", { repository: z.string() }, async ({ repository }) => text({ sha256: await git.stagedHash(repository) }));
  server.tool("git_commit", "Commit staged changes only, and only if their reviewed diff hash still matches. Requires Git-mutation policy, an allowed mutation root, and approved=true.", { repository: z.string(), message: z.string().min(1), expected_staged_hash: z.string(), approved: z.boolean() }, async ({ repository, message, expected_staged_hash, approved }) => {
    await gitMutationApproval(repository, approved); const result = await git.commit(repository, message, expected_staged_hash); audit("git.commit"); return text(result);
  });
  server.tool("git_repository_info", "Show repository root, current branch, HEAD, and remotes; read-only.", { repository: z.string() }, async ({ repository }) => text(JSON.parse(await git.info(repository))));
  server.tool("git_changed_files", "Show files changed in the working tree and index; read-only.", { repository: z.string() }, async ({ repository }) => text(await git.changedFiles(repository)));
  server.tool("git_fetch", "Fetch remote refs. Requires Git-mutation policy and approved=true.", { repository: z.string(), remote: z.string().default("origin"), approved: z.boolean() }, async ({ repository, remote, approved }) => {
    await gitMutationApproval(repository, approved); const result = await git.fetch(repository, remote); audit("git.fetch"); return text(result);
  });
  server.tool("git_pull", "Fast-forward only and only when the working tree is clean. Requires Git-mutation policy and approved=true.", { repository: z.string(), remote: z.string().default("origin"), branch: z.string(), approved: z.boolean() }, async ({ repository, remote, branch, approved }) => {
    await gitMutationApproval(repository, approved); const result = await git.pull(repository, remote, branch); audit("git.pull"); return text(result);
  });
  server.tool("git_push", "Push a named branch without force, only if HEAD still matches the reviewed SHA. Requires Git-mutation and Git-push policies, an allowed push root, and approved=true.", { repository: z.string(), remote: z.string().default("origin"), branch: z.string(), expected_head: z.string(), approved: z.boolean() }, async ({ repository, remote, branch, expected_head, approved }) => {
    await gitPushApproval(repository, approved); const result = await git.push(repository, remote, branch, expected_head); audit("git.push"); return text(result);
  });

  const owner = z.string().default(config.githubOwner);
  const repo = z.string();
  server.tool("github_get_user", "Get the authenticated GitHub user's account details; read-only.", {}, async () => text(await github.authenticatedUser()));
  server.tool("github_list_repositories", "List repositories visible to the configured token, optionally scoped to an owner; read-only.", { owner }, async ({ owner }) => text(await github.listRepositories(owner)));
  server.tool("github_get_repository", "Get repository metadata; read-only.", { owner, repository: repo }, async ({ owner, repository }) => text(await github.repository(owner, repository)));
  server.tool("github_create_repository", "Create a repository for the authenticated user or an organization. Requires GitHub-write policy and approved=true.", { owner: z.string().default(""), name: z.string(), description: z.string().default(""), private: z.boolean().default(true), approved: z.boolean() }, async ({ owner, name, description, private: isPrivate, approved }) => {
    approval(approved, config.githubWrites, "GitHub writes"); const result = await github.createRepository(name, description, isPrivate, owner); audit("github.create_repository"); return text(result);
  });
  server.tool("github_get_file", "Read repository file metadata/content response from GitHub; read-only.", { owner, repository: repo, path: z.string(), ref: z.string().optional() }, async ({ owner, repository, path, ref }) => text(await github.readFile(owner, repository, path, ref)));
  server.tool("github_list_contents", "List files and directories at a repository path/ref; read-only.", { owner, repository: repo, path: z.string().default(""), ref: z.string().optional() }, async ({ owner, repository, path, ref }) => text(await github.contents(owner, repository, path, ref)));
  server.tool("github_get_commit", "Get commit metadata, message, and file summary; read-only.", { owner, repository: repo, sha: z.string() }, async ({ owner, repository, sha }) => text(await github.commit(owner, repository, sha)));
  server.tool("github_list_branches", "List repository branches; read-only.", { owner, repository: repo }, async ({ owner, repository }) => text(await github.branches(owner, repository)));
  server.tool("github_create_or_update_file", "Create or update a GitHub file on a branch. Supply the current blob SHA when updating. Requires GitHub-write policy and approved=true.", { owner, repository: repo, path: z.string(), message: z.string().min(1), content: z.string(), branch: z.string(), sha: z.string().optional(), approved: z.boolean() }, async ({ owner, repository, path, message, content, branch, sha, approved }) => {
    approval(approved, config.githubWrites, "GitHub writes"); const result = await github.writeFile(owner, repository, path, message, content, branch, sha); audit("github.write_file"); return text(result);
  });
  server.tool("github_create_branch", "Create a GitHub branch from an existing branch. Requires GitHub-write policy and approved=true.", { owner, repository: repo, branch: z.string(), from_branch: z.string().default("main"), approved: z.boolean() }, async ({ owner, repository, branch, from_branch, approved }) => {
    approval(approved, config.githubWrites, "GitHub writes"); const result = await github.createBranch(owner, repository, branch, from_branch); audit("github.create_branch"); return text(result);
  });
  server.tool("github_create_pull_request", "Open a pull request. Requires GitHub-write policy and approved=true.", { owner, repository: repo, title: z.string(), head: z.string(), base: z.string(), body: z.string().default(""), approved: z.boolean() }, async ({ owner, repository, title, head, base, body, approved }) => {
    approval(approved, config.githubWrites, "GitHub writes"); const result = await github.createPullRequest(owner, repository, title, head, base, body); audit("github.create_pull_request"); return text(result);
  });
  server.tool("github_list_pull_requests", "List pull requests by state; read-only.", { owner, repository: repo, state: z.enum(["open", "closed", "all"]).default("open") }, async ({ owner, repository, state }) => text(await github.pullRequests(owner, repository, state)));
  server.tool("github_get_pull_request", "Get pull request details; read-only.", { owner, repository: repo, number: z.number().int().positive() }, async ({ owner, repository, number }) => text(await github.pullRequest(owner, repository, number)));
  server.tool("github_merge_pull_request", "Merge a pull request using GitHub's configured method. Requires GitHub-write policy and approved=true.", { owner, repository: repo, number: z.number().int().positive(), merge_method: z.enum(["merge", "squash", "rebase"]).default("merge"), commit_title: z.string().optional(), commit_message: z.string().optional(), approved: z.boolean() }, async ({ owner, repository, number, merge_method, commit_title, commit_message, approved }) => {
    approval(approved, config.githubWrites, "GitHub writes"); const result = await github.mergePullRequest(owner, repository, number, merge_method, commit_title, commit_message); audit("github.merge_pull_request"); return text(result);
  });
  server.tool("github_review_pull_request", "Submit a pull-request review. Requires GitHub-write policy and approved=true.", { owner, repository: repo, number: z.number().int().positive(), event: z.enum(["APPROVE", "COMMENT", "REQUEST_CHANGES"]), body: z.string().default(""), approved: z.boolean() }, async ({ owner, repository, number, event, body, approved }) => {
    approval(approved, config.githubWrites, "GitHub writes"); const result = await github.reviewPullRequest(owner, repository, number, event, body); audit("github.review_pull_request"); return text(result);
  });
  server.tool("github_list_issues", "List repository issues by state; read-only.", { owner, repository: repo, state: z.enum(["open", "closed", "all"]).default("open") }, async ({ owner, repository, state }) => text(await github.issues(owner, repository, state)));
  server.tool("github_create_issue", "Create a GitHub issue. Requires GitHub-write policy and approved=true.", { owner, repository: repo, title: z.string(), body: z.string().default(""), approved: z.boolean() }, async ({ owner, repository, title, body, approved }) => {
    approval(approved, config.githubWrites, "GitHub writes"); const result = await github.createIssue(owner, repository, title, body); audit("github.create_issue"); return text(result);
  });
  server.tool("github_update_issue", "Update an issue title, body, or state. Requires GitHub-write policy and approved=true.", { owner, repository: repo, number: z.number().int().positive(), title: z.string().optional(), body: z.string().optional(), state: z.enum(["open", "closed"]).optional(), approved: z.boolean() }, async ({ owner, repository, number, title, body, state, approved }) => {
    approval(approved, config.githubWrites, "GitHub writes"); const result = await github.updateIssue(owner, repository, number, title, body, state); audit("github.update_issue"); return text(result);
  });
  server.tool("github_list_workflows", "List GitHub Actions workflows configured in the repository; read-only.", { owner, repository: repo }, async ({ owner, repository }) => text(await github.workflows(owner, repository)));
  server.tool("github_get_workflow_runs", "List recent GitHub Actions workflow runs; read-only.", { owner, repository: repo }, async ({ owner, repository }) => text(await github.workflowRuns(owner, repository)));
  server.tool("github_workflow_logs", "Read bounded text logs from a GitHub Actions run archive; the token must have GitHub Actions log-read permission.", { owner, repository: repo, run_id: z.number().int().positive() }, async ({ owner, repository, run_id }) => text(await github.workflowLogs(owner, repository, run_id)));
  server.tool("github_list_releases", "List repository releases; read-only.", { owner, repository: repo }, async ({ owner, repository }) => text(await github.releases(owner, repository)));
  server.tool("github_create_release", "Create a GitHub release. Requires GitHub-write policy and approved=true.", { owner, repository: repo, tag_name: z.string().min(1), name: z.string().min(1), body: z.string().default(""), target_commitish: z.string().default("main"), draft: z.boolean().default(false), prerelease: z.boolean().default(false), approved: z.boolean() }, async ({ owner, repository, tag_name, name, body, target_commitish, draft, prerelease, approved }) => {
    approval(approved, config.githubWrites, "GitHub writes"); const result = await github.createRelease(owner, repository, tag_name, name, body, target_commitish, draft, prerelease); audit("github.create_release"); return text(result);
  });
  server.tool("github_list_tags", "List repository tags; read-only.", { owner, repository: repo }, async ({ owner, repository }) => text(await github.tags(owner, repository)));
}

# MCP tool reference

All mutating tools require the corresponding permission setting and `approved: true`. Filesystem and Git operations are constrained to configured roots; GitHub operations also require token scopes that authorize the request. The default permission profile is read-only.

## Filesystem

| Tool | Arguments | Effect and authorization |
|---|---|---|
| `filesystem_list` | `path` (default `.`) | List workspace directory entries; read-only. |
| `filesystem_read` | `path` | Read a UTF-8 file under the configured size limit; read-only. |
| `filesystem_read_multiple_files` | `paths` (1–50) | Read several files; the call fails if any path is invalid. |
| `filesystem_write` | `path`, `content`, `approved` | Create or replace a file; requires `TRT_ENABLE_WORKSPACE_WRITES=true` and a configured write root. |
| `filesystem_edit` | `path`, `old_text`, `new_text`, `approved` | Replace exactly one non-empty matching string; requires workspace-write permission and an allowed write root. |
| `filesystem_create_directory` | `path`, `approved` | Create directories; requires workspace-write permission and an allowed write root. |
| `filesystem_move` | `source`, `destination`, `approved` | Move or rename without overwriting; both paths must be in allowed write roots. |
| `filesystem_delete` | `path`, `approved` | Permanently delete one regular file only; requires `TRT_ENABLE_FILESYSTEM_DELETE=true` and a configured delete root. Directories, symlinks, and paths containing symlinks are refused. |
| `filesystem_search` | `path`, `query`, `max_results` (default 100, max 500) | Search text while skipping symlinks and enforcing file/scan limits. |
| `filesystem_stat` | `path` | Get basic file metadata; read-only. |

All filesystem tools are confined to `TRT_WORKSPACE_ROOTS`. Additional write and delete roots must be subsets of those roots.

## Git

`repository` must resolve beneath `TRT_GIT_ROOTS`. Mutation tools also require explicit root allowlists. Commands execute without a shell; staging requires selected repository-relative paths and never stages all files implicitly.

| Tool | Arguments | Effect and authorization |
|---|---|---|
| `git_status` | `repository` | Read status. |
| `git_diff` | `repository`, `staged` (default false) | Read a staged or unstaged diff. |
| `git_log` | `repository`, `limit` (default 10, max 100) | Read recent commits. |
| `git_branch_list` | `repository` | List local and remote branches. |
| `git_branch_create` | `repository`, `branch`, `switch_to`, `approved` | Create a branch; requires Git-mutation permission and an allowed mutation root. |
| `git_switch_branch` | `repository`, `branch`, `approved` | Switch branches; Git refuses to overwrite local changes. |
| `git_stage` | `repository`, explicit `files`, `approved` | Stage only selected paths; requires Git-mutation permission. |
| `git_unstage` | `repository`, explicit `files`, `approved` | Unstage selected paths while retaining worktree contents. |
| `git_staged_change_hash` | `repository` | Return a SHA-256 hash for the staged diff to review before commit. |
| `git_commit` | `repository`, `message`, `expected_staged_hash`, `approved` | Commit staged changes only if the reviewed diff hash still matches. |
| `git_repository_info` | `repository` | Read root, branch, HEAD, and redacted remotes. |
| `git_changed_files` | `repository` | Read changed paths. |
| `git_fetch` | `repository`, `remote`, `approved` | Fetch refs; requires Git-mutation permission. |
| `git_pull` | `repository`, `remote`, `branch`, `approved` | Fast-forward only with a clean worktree. |
| `git_push` | `repository`, `remote`, `branch`, `expected_head`, `approved` | Non-force push only after confirming HEAD; requires Git-mutation and Git-push permission plus an allowed push root. |

## GitHub

`owner` defaults to `GITHUB_OWNER`; repository operations require `repository`. Set `GITHUB_TOKEN` in the server environment and grant only the scopes needed. Write operations require `TRT_ENABLE_GITHUB_WRITES=true` and `approved: true`; GitHub enforces the token's own permissions.

| Tool | Arguments | Effect and authorization |
|---|---|---|
| `github_get_user` | none | Read authenticated account details. |
| `github_list_repositories` | optional `owner` | List repositories visible to the token. |
| `github_get_repository` | `owner`, `repository` | Read repository metadata. |
| `github_create_repository` | `owner`, `name`, `description`, `private`, `approved` | Create a repository; GitHub-write permission. |
| `github_get_file` | `owner`, `repository`, `path`, optional `ref` | Read repository file content/metadata (1 MiB limit). |
| `github_list_contents` | `owner`, `repository`, optional `path`, `ref` | List repository contents. |
| `github_get_commit` | `owner`, `repository`, `sha` | Read commit details. |
| `github_list_branches` | `owner`, `repository` | List branches. |
| `github_create_or_update_file` | `owner`, `repository`, `path`, `message`, `content`, `branch`, optional `sha`, `approved` | Write a repository file; updates require the current blob SHA. |
| `github_create_branch` | `owner`, `repository`, `branch`, `from_branch`, `approved` | Create a branch. |
| `github_list_pull_requests` | `owner`, `repository`, `state` | List pull requests (`open`, `closed`, or `all`). |
| `github_get_pull_request` | `owner`, `repository`, positive `number` | Read pull request details. |
| `github_create_pull_request` | `owner`, `repository`, `title`, `head`, `base`, `body`, `approved` | Create a pull request. |
| `github_merge_pull_request` | `owner`, `repository`, `number`, `merge_method`, optional commit fields, `approved` | Merge with GitHub confirmation; GitHub-write permission. |
| `github_review_pull_request` | `owner`, `repository`, `number`, `event`, `body`, `approved` | Submit a review. |
| `github_list_issues` | `owner`, `repository`, `state` | List issues by state. |
| `github_create_issue` | `owner`, `repository`, `title`, `body`, `approved` | Create an issue. |
| `github_update_issue` | `owner`, `repository`, `number`, optional `title`, `body`, `state`, `approved` | Update an issue. |
| `github_list_workflows` | `owner`, `repository` | List configured Actions workflows. |
| `github_get_workflow_runs` | `owner`, `repository` | List recent workflow runs. |
| `github_workflow_logs` | `owner`, `repository`, positive `run_id` | Read bounded workflow log text where token permissions allow. |
| `github_list_releases` | `owner`, `repository` | List releases. |
| `github_create_release` | `owner`, `repository`, `tag_name`, `name`, `body`, `target_commitish`, `draft`, `prerelease`, `approved` | Create a release; GitHub-write permission. |
| `github_list_tags` | `owner`, `repository` | List tags. |

The server does not expose a workflow-dispatch or deployment tool.

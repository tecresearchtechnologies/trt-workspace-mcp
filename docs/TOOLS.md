# MCP tool reference

All tools return MCP text content containing JSON or text. Paths/repositories are validated by the server, not trusted from tool arguments. Read tools fail explicitly when inputs are missing, inaccessible, outside configured roots, or unsupported. GitHub failures include HTTP status, a bounded API message, rate-limit timing when available, and request ID; credentials are redacted. Mutating tools require the listed environment permission **and** `approved: true`.

## Filesystem

| Tool | Arguments | Output | Permission / common failures |
|---|---|---|---|
| `filesystem_list_directory` | `path` (default `.`) | Name/type entries | Read-only; path/root errors |
| `filesystem_read_file` | `path` | UTF-8 text | Read-only; non-file, encoding/read, or size limit |
| `filesystem_read_multiple_files` | `paths` (1–50) | Path/content array | Read-only; any invalid/read failure fails the call |
| `filesystem_write_file` | `path`, `content`, `approved` | Written flag/byte count | `TRT_ENABLE_WORKSPACE_WRITES`; root, size, or permission failure |
| `filesystem_create_directory` | `path`, `approved` | Created flag | Workspace-write permission |
| `filesystem_move` | `source`, `destination`, `approved` | Moved flag | Workspace-write; refuses existing destination |
| `filesystem_search` | `path`, `query`, `max_results` (default 100, max 500) | Matches with relative path, line number/text, scanned count, skipped large files, truncation flag | Read-only; skips symlinks, files over file limit, and caps total scan at 32 MiB |
| `filesystem_get_metadata` | `path` | Input path, size, file/directory flags, created/modified times, mode | Read-only |
| `filesystem_edit_file` | `path`, `old_text`, `new_text`, `approved` | Edited flag | Workspace-write; requires exactly one non-empty match and file within limits |

File access is confined to `TRT_WORKSPACE_ROOTS`; configured roots must exist. The server follows only paths whose canonical target remains under a root. Search never traverses symlinks.

## Git

`repository` must resolve to a repository under `TRT_GIT_ROOTS`.

| Tool | Arguments | Output | Permission / common failures |
|---|---|---|---|
| `git_status` | `repository` | Short branch/status text | Read-only |
| `git_diff` | `repository`, `staged` (default false) | Diff text | Read-only |
| `git_log` | `repository`, `limit` (default 10, max 100) | One-line commits | Read-only |
| `git_list_branches` | `repository` | Local/remote branches | Read-only |
| `git_create_branch` | `repository`, `branch`, `switch_to` (default false), `approved` | Git result | Git-mutation permission; invalid/existing branch or dirty-tree errors |
| `git_switch_branch` | `repository`, `branch`, `approved` | Git result | Git-mutation permission; Git refuses overwritten local changes |
| `git_stage_files` | `repository`, explicit `files`, `approved` | Status | Git-mutation permission; rejects absolute/traversal paths and directory staging |
| `git_unstage_files` | `repository`, explicit `files`, `approved` | Status | Git-mutation permission; index-only operation, worktree retained |
| `git_staged_change_hash` | `repository` | SHA-256 of binary staged diff | Read-only; inspect `git_diff(staged=true)` before commit |
| `git_commit` | `repository`, `message`, `expected_staged_hash`, `approved` | Commit output | Git-mutation permission; fails if the staged diff hash changed; does not stage |
| `git_repository_info` | `repository` | Root, branch, HEAD, remotes | Read-only |
| `git_changed_files` | `repository` | Status lines | Read-only |
| `git_fetch` | `repository`, `remote` (default `origin`), `approved` | Fetch output | Git-mutation permission |
| `git_pull` | `repository`, `remote`, `branch`, `approved` | Pull output | Git-mutation permission; refuses dirty worktree and non-fast-forward |
| `git_push` | `repository`, `remote`, `branch`, `expected_head`, `approved` | Push output | `TRT_ENABLE_GIT_PUSH`; compares HEAD before non-force push |

Git commands use argument arrays without a shell. Failure details are intentionally generic to avoid leaking host paths or command environments.

## GitHub

Unless specified, `owner` defaults to `GITHUB_OWNER`; `repository` is required. `GITHUB_TOKEN` must be set. GitHub's token/repository policy must independently permit each action.

| Tool | Arguments | Output | Permission / common failures |
|---|---|---|---|
| `github_list_repositories` | `owner` (optional) | Repository API results | Read-only |
| `github_get_repository` | `owner`, `repository` | Repository metadata | Read-only |
| `github_create_repository` | `owner` (empty means authenticated user), `name`, `description`, `private` (default true), `approved` | Created repository | GitHub-write permission and account/org create-repo access |
| `github_read_file` | `owner`, `repository`, `path`, optional `ref` | File metadata and UTF-8/base64 contents | Read-only; 1 MiB file limit |
| `github_list_contents` | `owner`, `repository`, `path` (default empty), optional `ref` | Contents entries | Read-only |
| `github_get_commit` | `owner`, `repository`, `sha` | Commit metadata/message/file summary | Read-only |
| `github_list_branches` | `owner`, `repository` | Branch list | Read-only |
| `github_write_file` | `owner`, `repository`, `path`, `message`, `content`, `branch`, optional `sha`, `approved` | Commit/content response | GitHub-write; update requires current blob SHA |
| `github_create_branch` | `owner`, `repository`, `branch`, `from_branch` (default `main`), `approved` | Ref response | GitHub-write; base ref must exist |
| `github_create_pull_request` | `owner`, `repository`, `title`, `head`, `base`, `body`, `approved` | Pull request | GitHub-write |
| `github_get_pull_request` | `owner`, `repository`, positive `number` | Pull request details | Read-only |
| `github_review_pull_request` | `owner`, `repository`, positive `number`, `event` (`APPROVE`, `COMMENT`, `REQUEST_CHANGES`), `body`, `approved` | Review response | GitHub-write; GitHub review permissions apply |
| `github_list_issues` | `owner`, `repository`, `state` (`open`, `closed`, `all`) | Issue results | Read-only |
| `github_create_issue` | `owner`, `repository`, `title`, `body`, `approved` | Issue response | GitHub-write |
| `github_update_issue` | `owner`, `repository`, positive `number`, optional `title`, `body`, `state`, `approved` | Issue response | GitHub-write |
| `github_workflow_runs` | `owner`, `repository` | Recent workflow runs | Actions read access |
| `github_workflow_logs` | `owner`, `repository`, positive `run_id` | Bounded extracted text logs | Actions log read access; archive size/extraction limit |
| `github_list_releases` | `owner`, `repository` | Releases | Read-only |
| `github_list_tags` | `owner`, `repository` | Tags | Read-only |

The server does not expose a GitHub pull-request merge tool or workflow-dispatch/deployment MCP tool.

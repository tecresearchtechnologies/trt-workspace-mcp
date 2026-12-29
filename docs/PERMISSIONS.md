# Permission profiles

The implicit **read-only** profile is the default. Add only the profile needed:

| Profile | Setting / mechanism | Covered operations |
|---|---|---|
| Read-only | All mutation flags omitted or `false` | Read/list/search/status/diff/log/repository metadata |
| Workspace write | `TRT_ENABLE_WORKSPACE_WRITES=true`, `TRT_WORKSPACE_WRITE_ROOTS`, and per-call `approved=true` | File create/replace/edit/move/directory creation only within listed write roots |
| File deletion | `TRT_ENABLE_FILESYSTEM_DELETE=true`, `TRT_WORKSPACE_DELETE_ROOTS`, and per-call `approved=true` | Permanently delete one regular file; directories, symlinks, and symlink paths are refused |
| Git mutation | `TRT_ENABLE_GIT_MUTATIONS=true`, `TRT_GIT_MUTATION_ROOTS`, and per-call approval | Branch create/switch, explicit stage/unstage, commit, fetch/pull only within listed mutation roots |
| Git push | `TRT_ENABLE_GIT_PUSH=true`, `TRT_GIT_PUSH_ROOTS`, Git-mutation permission, and per-call approval | Named branch push only within listed push roots; force-push is not supported |
| GitHub write | `TRT_ENABLE_GITHUB_WRITES=true` plus per-call approval | Repo/file/branch/PR/review/issue/release writes, including PR merges |
| Deployment | Protected GitHub Environment reviewer approval | Manual VPS deployment workflow only; no MCP deployment tool exists. The setup profile does not grant local MCP mutation permissions. |

For commits, inspect `git_diff(staged=true)`, obtain `git_staged_change_hash`, then pass that hash and `approved=true`; the server refuses a changed index. For pushes, inspect status/log and pass the expected HEAD SHA. `approved=true` is a client acknowledgement, not proof of human consent. Configure the MCP client to prompt for every mutating tool and keep flags off for untrusted callers.

Setup leaves all write, deletion, and Git mutation roots empty. To grant writes or deletion to one configured workspace without enabling them in another, add only that absolute path to `TRT_WORKSPACE_WRITE_ROOTS` or `TRT_WORKSPACE_DELETE_ROOTS`, respectively, and enable the matching flag. Similarly, list only intended repositories in `TRT_GIT_MUTATION_ROOTS`, and only a subset of those in `TRT_GIT_PUSH_ROOTS`. All such roots must also be within their corresponding read roots. Docker Compose keeps the host workspace mount read-only; changing a permission flag does not make that mount writable.

No tool can stage all content implicitly: stage/unstage require selected file paths, and directory staging is rejected. Commit never stages. Pull refuses dirty worktrees and is fast-forward-only.

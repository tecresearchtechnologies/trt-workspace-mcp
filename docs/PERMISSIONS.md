# Permission profiles

The implicit **read-only** profile is the default. Add only the profile needed:

| Profile | Setting / mechanism | Covered operations |
|---|---|---|
| Read-only | All mutation flags omitted or `false` | Read/list/search/status/diff/log/repository metadata |
| Workspace write | `TRT_ENABLE_WORKSPACE_WRITES=true` plus per-call `approved=true` | File create/replace/edit/move/directory creation |
| Git mutation | `TRT_ENABLE_GIT_MUTATIONS=true` plus per-call approval | Branch create/switch, explicit stage/unstage, commit, fetch/pull |
| Git push | `TRT_ENABLE_GIT_PUSH=true` plus per-call approval | Named branch push; force-push is not supported |
| GitHub write | `TRT_ENABLE_GITHUB_WRITES=true` plus per-call approval | Repo/file/branch/PR/review/issue writes |
| Deployment | Protected GitHub Environment reviewer approval | Manual VPS deployment workflow only; no MCP deployment tool exists |

For commits, inspect `git_diff(staged=true)`, obtain `git_staged_change_hash`, then pass that hash and `approved=true`; the server refuses a changed index. For pushes, inspect status/log and pass the expected HEAD SHA. `approved=true` is a client acknowledgement, not proof of human consent. Configure the MCP client to prompt for every mutating tool and keep flags off for untrusted callers.

No tool can stage all content implicitly: stage/unstage require selected file paths, and directory staging is rejected. Commit never stages. Pull refuses dirty worktrees and is fast-forward-only.

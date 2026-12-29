# GitHub integration

Set `GITHUB_TOKEN` in the process environment or a root-owned, restricted environment file; optionally set `GITHUB_OWNER` as the default tool owner. The implementation uses GitHub's HTTPS REST API and never logs the token.

Use a fine-grained PAT restricted to only the intended repositories. Read tools typically need Metadata read, Contents read, Pull requests read, Issues read, Actions read, and Commit statuses/Checks read as applicable. Mutations need only the corresponding write permissions. Creating repositories requires account or organization repository-creation privileges. Exact permissions depend on the tool and repository policy; GitHub remains the authority and errors include HTTP status/rate-limit timing/request ID.

Tools include authenticated user details; repository list/details/create; repository content listing/file read/write; branch list/create; commit details; pull request list/create/read/review/merge; issues list/create/update; workflow listing/run status/log archives; and release list/create and tags. Every mutation requires GitHub-write policy and per-call approval, and the API must confirm success. File reads return decoded UTF-8 where possible or base64 for binary data. Workflow log extraction is bounded and logs may contain sensitive application output; review token scopes.

GitHub's official MCP server is a separate Go application. This TypeScript project uses the public GitHub API and does not embed its source. See [ARCHITECTURE.md](../ARCHITECTURE.md) for upstream/license comparison.

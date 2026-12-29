# Security

## Safe defaults

- Filesystem, Git mutations, Git pushes, and GitHub writes are disabled unless their separate configuration flags are enabled.
- Filesystem/Git roots are explicit configuration. Filesystem paths are resolved against canonical roots and symlink targets outside roots are rejected. File I/O is size-limited.
- Git commands use `execFile` argument arrays without shell interpolation. Staging requires explicit relative paths; commit never stages; pull is fast-forward-only and clean-tree-only; push cannot force.
- GitHub credentials are read from `GITHUB_TOKEN`; requests use HTTPS; credentials and request bodies are not written to logs.
- HTTP binds to loopback only, requires a 32-character bearer token, checks supplied origins, bounds request size, and keeps health output minimal. Use a TLS reverse proxy.
- Mutation policy is enforced in tool handlers and requires a separate `approved: true` per operation.

## Important limitations

The HTTP bearer token is a single shared credential, not multi-user authentication. Do not expose this service to multiple untrusted users. There is no OAuth login, user identity mapping, per-user root isolation, or native MCP elicitation/user-approval negotiation; the approval parameter is a caller acknowledgement, not cryptographic proof of human consent. Keep mutation flags disabled unless the client enforces confirmation and the operator trusts every caller.

GitHub workflow logs may contain accidentally exposed application secrets. They are returned only to an authenticated caller with GitHub Actions log access and are not written to server logs; GitHub's masking is not a substitute for reviewing log contents.

Filesystem canonical-path checks are performed immediately before operations but Node's path APIs do not provide race-free `openat`-style traversal for every operation. Do not give untrusted local users write access to workspace parent directories while the service runs. For hostile multi-user environments, run isolated service instances with OS-level per-user filesystem permissions.

GitHub token permissions are ultimately enforced by GitHub. Use a fine-grained token with only the required repositories and permissions, rotate it, and keep it in the service environment file with restricted permissions. API error details are limited to status, a short GitHub message, and request ID.

The HTTP implementation requires `Content-Length`; ensure the reverse proxy also applies a request-body limit. `Origin` is a browser CSRF defense, not authentication.

## Deployment

The manual deployment workflow targets one GitHub Environment per run. Set required reviewers for production environments, use pinned host fingerprints (`VPS_KNOWN_HOSTS`), store SSH keys only in environment secrets, restrict the deploy account's sudo rule to the deployment helper, and never reuse these assets for unrelated production services. The repository does not bootstrap or deploy to a VPS automatically.

## Reporting

Do not open public issues for unpatched vulnerabilities. Report suspected security problems privately to the repository maintainers with reproduction details that avoid real credentials or user data.

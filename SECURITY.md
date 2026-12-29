# Security

Developed by **Brijesh Nishad | Full Stack Engineer**.

## Safe defaults and permission boundaries

- Filesystem writes, Git mutations, Git push, and GitHub writes default to disabled. A mutating call requires its matching server-side flag and `approved: true`.
- Workspace read roots, Git roots, filesystem-write roots, Git-mutation roots, and Git-push roots are separately configurable. Mutation roots must be contained within read roots. Setup leaves every mutation allowlist empty.
- Filesystem paths are resolved against canonical roots; traversal and symlink escapes are rejected. File reads and writes are size-limited.
- Git commands use `execFile` argument arrays without shell interpolation. Staging requires selected relative paths; commit never stages; pull is fast-forward-only and requires a clean tree; push cannot force and requires the expected HEAD.
- GitHub credentials are read from `GITHUB_TOKEN`; they are not persisted by setup or written to audit logs.
- Remote HTTP binds to loopback by default, requires a 32-character bearer token, validates supplied Origins against an exact allowlist, bounds request size, and keeps health output minimal.
- Docker runs non-root, drops capabilities, uses a read-only root filesystem and workspace mount, binds the host port only to loopback, and does not mount the Docker socket.

An `approved: true` argument is a caller acknowledgement, not proof of human consent. Configure clients to show meaningful confirmation for every mutating tool; keep mutations disabled when that cannot be assured.

## Important limitations

The HTTP bearer token is a single shared principal, not multi-user authentication. Every token holder sees the same configured roots and permissions. OAuth, user identity mapping, per-user workspace isolation, and token exchange are not implemented. Do not expose this service to multiple untrusted users.

Filesystem canonical-path checks run immediately before operations, but Node path APIs cannot guarantee race-free `openat`-style traversal for every operation. Do not give untrusted local users write access to workspace parent directories while the service runs. Use isolated service instances and OS permissions in hostile multi-user environments.

GitHub token permissions are ultimately enforced by GitHub. Use a fine-grained token restricted to only the required repositories and permissions, rotate it, and supply it through the server process environment or an external protected file. GitHub workflow logs may contain secrets that were already exposed by the workflow; inspect them before returning logs to a client.

The HTTP implementation requires `Content-Length` and rejects MCP request bodies larger than 1 MiB. `Origin` validation is a browser CSRF control, not authentication. `/healthz` is unauthenticated and returns only service status.

## Deployment requirements

The single manual deployment workflow uses pinned SSH host keys, a `production` GitHub Environment, immutable image digests, external environment configuration, a dedicated Nginx site, and rollback. Configure required reviewers in GitHub settings and verify them before using the workflow; a YAML Environment reference alone does not enforce approval. DNS, TLS certificates, and host firewall changes are operator prerequisites and are not automated.

## Future multi-user architecture

Multi-user support requires a separately designed and tested identity layer: OAuth/OIDC issuer and audience validation; short-lived identity-bound tokens; server-owned principal-to-workspace mapping; per-user roots, credentials, permissions, and audit; session binding; revocation; and cross-tenant adversarial tests. Paths or GitHub credentials must never be selected from untrusted client-supplied identity data. This is a future architecture, not a feature of this release.

## Reporting

Report suspected security problems through the repository's private security reporting channel. Do not include real credentials, private keys, production data, or exploitable details in public issues.

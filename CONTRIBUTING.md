# Contributing

1. Create a feature branch and keep changes scoped.
2. Install with `npm ci`.
3. Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm run validate:deploy`.
4. Add focused tests for behavior and security boundaries introduced or changed.
5. Never include real tokens, private keys, environment files, or production data.
6. Document any security limitation or intentionally unsupported operation.

CI runs the same quality checks for pull requests and pushes to `main`. Deployments are manually initiated through the protected GitHub Environments workflow and are not part of ordinary CI.

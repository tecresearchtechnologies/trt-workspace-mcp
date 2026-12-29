import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const targets = new Set(["production"]);

export function validateProtectedEnvironment(name, environment) {
  if (!targets.has(name)) throw new Error(`Unsupported deployment environment: ${name}`);
  const reviewers = (environment.protection_rules ?? [])
    .filter((rule) => rule.type === "required_reviewers")
    .flatMap((rule) => rule.reviewers ?? []);
  if (reviewers.length === 0) {
    throw new Error(`Deployment environment '${name}' has no required reviewers; configure GitHub Environment protection before deploying.`);
  }
}

async function main() {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN, DEPLOY_TARGET } = process.env;
  if (!GITHUB_API_URL || !GITHUB_REPOSITORY || !GITHUB_TOKEN || !DEPLOY_TARGET) {
    throw new Error("Missing GitHub Actions environment metadata for deployment protection check.");
  }
  if (!targets.has(DEPLOY_TARGET)) throw new Error(`Unsupported deployment environment: ${DEPLOY_TARGET}`);
  const url = `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/environments/${encodeURIComponent(DEPLOY_TARGET)}`;
  const response = await fetch(url, {
    headers: {
      authorization: `Bearer ${GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) {
    throw new Error(`Deployment environment '${DEPLOY_TARGET}' does not exist; create it and configure required reviewers.`);
  }
  if (!response.ok) {
    throw new Error(`Unable to verify reviewers for '${DEPLOY_TARGET}' (GitHub API HTTP ${response.status}); deployment blocked.`);
  }
  validateProtectedEnvironment(DEPLOY_TARGET, await response.json());
  process.stdout.write(`Verified required reviewers are configured for '${DEPLOY_TARGET}'.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Deployment protection check failed"}\n`);
    process.exitCode = 1;
  });
}

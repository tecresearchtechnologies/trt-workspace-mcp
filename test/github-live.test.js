import assert from "node:assert/strict";
import test from "node:test";
import { GitHubApi } from "../dist/github.js";

const enabled = process.env.TRT_GITHUB_LIVE_TEST === "true";

test("optional live GitHub token and repository read check", { skip: !enabled }, async () => {
  const token = process.env.GITHUB_TOKEN;
  const owner = process.env.TRT_GITHUB_TEST_OWNER;
  const repository = process.env.TRT_GITHUB_TEST_REPOSITORY;
  assert.ok(token, "Set GITHUB_TOKEN to a dedicated fine-grained read-only test token.");
  assert.ok(owner && repository, "Set the dedicated test repository owner and name.");
  const api = new GitHubApi({ githubToken: token });
  const [identity, details] = await Promise.all([
    api.authenticatedUser(),
    api.repository(owner, repository),
  ]);
  assert.ok(identity.id && identity.login);
  assert.equal(details.full_name?.toLowerCase(), `${owner}/${repository}`.toLowerCase());
});

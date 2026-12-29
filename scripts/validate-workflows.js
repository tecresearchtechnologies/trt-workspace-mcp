import { readFile } from "node:fs/promises";
import { parse } from "yaml";

for (const file of [".github/workflows/ci.yml", ".github/workflows/deploy.yml", ".github/workflows/release.yml"]) {
  const document = parse(await readFile(file, "utf8"));
  if (!document || typeof document !== "object" || !document.jobs) throw new Error(`${file} is not a valid GitHub Actions workflow`);
  if (file.endsWith("/deploy.yml")) {
    if (!document.on?.workflow_dispatch || document.on?.push || document.on?.pull_request) {
      throw new Error("deploy.yml must be manually triggered only.");
    }
    if (Object.values(document.jobs).some((job) => job.strategy?.matrix)) {
      throw new Error("deploy.yml must target exactly one VPS without a matrix.");
    }
    if (!Object.values(document.jobs).some((job) => job.environment === "production")) {
      throw new Error("deploy.yml must use the production GitHub Environment.");
    }
  }
  console.log(`Validated ${file}`);
}

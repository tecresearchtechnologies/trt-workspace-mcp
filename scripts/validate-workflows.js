import { readFile } from "node:fs/promises";
import { parse } from "yaml";

for (const file of [".github/workflows/ci.yml", ".github/workflows/deploy-vps.yml"]) {
  const document = parse(await readFile(file, "utf8"));
  if (!document || typeof document !== "object" || !document.jobs) throw new Error(`${file} is not a valid GitHub Actions workflow`);
  console.log(`Validated ${file}`);
}

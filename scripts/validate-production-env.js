import { readFile } from "node:fs/promises";

async function main() {
  const filename = process.argv[2];
  if (!filename) throw new Error("Pass a protected environment file to validate.");
  const content = await readFile(filename, "utf8");
  if (Buffer.byteLength(content, "utf8") > 65_536 || content.includes("\0")) {
    throw new Error("Application environment file exceeds the supported size or contains invalid data.");
  }
  let token;
  const seen = new Set();
  for (const [index, raw] of content.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(raw);
    if (!match) throw new Error(`Application environment file has an unsupported entry at line ${index + 1}.`);
    const [, key, value] = match;
    if (seen.has(key)) throw new Error(`Application environment file contains a duplicate key: ${key}.`);
    seen.add(key);
    if (key === "TRT_HTTP_BEARER_TOKEN") token = value;
  }
  if (!token || token.length < 32 || token.includes('"') || token.includes("'") || /\s/.test(token) || /REPLACE/i.test(token)) {
    throw new Error("APP_ENV_FILE must provide an unquoted, non-placeholder TRT_HTTP_BEARER_TOKEN of at least 32 characters.");
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : "Production environment validation failed"}\n`);
  process.exitCode = 1;
});

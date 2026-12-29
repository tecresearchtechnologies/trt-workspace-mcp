import { readFile, readdir } from "node:fs/promises";
import { parse } from "yaml";

const composeText = await readFile("compose.yaml", "utf8");
const compose = parse(composeText);
const service = compose?.services?.["trt-workspace-mcp"];
if (!service) throw new Error("Compose must define the TRT Workspace MCP service.");
if (service.read_only !== true) throw new Error("The production Compose service must use a read-only root filesystem.");
if (service.pull_policy !== "always" || service.image !== "${TRT_MCP_IMAGE:-ghcr.io/tecresearchtechnologies/trt-workspace-mcp:latest}") {
  throw new Error("Compose must default to the GHCR latest tag and always pull the configured image.");
}
if (!service.ports?.some((port) => typeof port === "string" && port.startsWith("127.0.0.1:"))) {
  throw new Error("Compose must publish only on loopback.");
}
if (!service.volumes?.some((volume) => volume.read_only === true && volume.target === "/workspaces")) {
  throw new Error("Compose must mount the authorized workspace read-only.");
}
if (!service.healthcheck || !service.cap_drop?.includes("ALL") || !service.security_opt?.includes("no-new-privileges:true")) {
  throw new Error("Compose is missing required container safety controls.");
}

const dockerfile = await readFile("Dockerfile", "utf8");
if (!/^FROM node:24-[^\n]+ AS build$/m.test(dockerfile) ||
    !/npm ci --omit=dev/.test(dockerfile) ||
    !/^USER 10001:10001$/m.test(dockerfile) ||
    /^(?:ARG|ENV)\s+\w*(?:TOKEN|SECRET|PASSWORD)\w*=/im.test(dockerfile)) {
  throw new Error("Dockerfile must use supported Node LTS, production-only runtime dependencies, a non-root user, and no build-time secrets.");
}

const workflowFiles = await readdir(".github/workflows");
const deployWorkflows = workflowFiles.filter((file) => /^deploy.*\.ya?ml$/.test(file));
if (deployWorkflows.length !== 1 || deployWorkflows[0] !== "deploy.yml") {
  throw new Error(`Expected exactly one deployment workflow (.github/workflows/deploy.yml), found: ${deployWorkflows.join(", ") || "none"}.`);
}

const packageJson = JSON.parse(await readFile("package.json", "utf8"));
if (!packageJson.bin?.["trt-workspace-mcp"] || !packageJson.files?.includes("scripts/setup.js")) {
  throw new Error("npm installation must provide the server command and bundled setup wizard.");
}

console.log("Validated Compose, Dockerfile, single deployment workflow, and npm package entries.");

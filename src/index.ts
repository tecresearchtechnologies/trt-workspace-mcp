import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { registerWorkspaceTools } from "./tools.js";

function makeServer(): McpServer {
  const server = new McpServer({ name: "trt-workspace-mcp", version: "1.0.0" });
  registerWorkspaceTools(server);
  return server;
}
function authorized(header: string | undefined, token: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
async function runHttp(): Promise&lt;void&gt; {
  const token = process.env.TRT_HTTP_BEARER_TOKEN ?? "";
  if (token.length &lt; 32) throw new Error("TRT_HTTP_BEARER_TOKEN must contain at least 32 characters");
  const host = process.env.TRT_HTTP_HOST ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "::1" && host !== "localhost") throw new Error("Bind to loopback only; expose through a TLS reverse proxy");
  const port = Number(process.env.TRT_HTTP_PORT ?? "8787");
  if (!Number.isInteger(port) || port &lt; 1024 || port &gt; 65535) throw new Error("Invalid TRT_HTTP_PORT");
  const origins = new Set((process.env.TRT_HTTP_ALLOWED_ORIGINS ?? "").split(",").map(v => v.trim()).filter(Boolean));
  const http = createServer(async (req, res) => {
    if (req.url === "/healthz" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({status:"ok",service:"trt-workspace-mcp"})); return;
    }
    if (req.url !== "/mcp" || req.method !== "POST") { res.writeHead(404).end(); return; }
    const origin = req.headers.origin;
    if (origin && origins.size > 0 && !origins.has(origin)) { res.writeHead(403).end("Origin not allowed"); return; }
    if (!authorized(req.headers.authorization, token)) { res.writeHead(401, {"www-authenticate":"Bearer"}).end("Unauthorized"); return; }
    try {
      const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
      const server = makeServer();
      await server.connect(transport);
      await transport.handleRequest(req,res);
      res.on("close",()=>{void transport.close();void server.close();});
    } catch (error) {
      if (!res.headersSent) res.writeHead(500).end("MCP request failed");
      process.stderr.write(String(error)+"\n");
    }
  });
  http.listen(port,host,()=>process.stderr.write(`TRT Workspace MCP listening on http://${host}:${port}/mcp\n`));
}
async function main(): Promise&lt;void&gt; {
  if (process.env.TRT_TRANSPORT === "http") return runHttp();
  const server = makeServer();
  await server.connect(new StdioServerTransport());
}
main().catch(error=>{process.stderr.write(String(error)+"\n");process.exitCode=1;});

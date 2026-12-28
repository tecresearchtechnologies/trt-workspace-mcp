import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import path from "node:path";
const execFileAsync=promisify(execFile);
const roots=(process.env.TRT_WORKSPACE_ROOTS??process.cwd()).split(",").map(v=>path.resolve(v.trim())).filter(Boolean);
const writesEnabled=process.env.TRT_ENABLE_WRITES==="true";
function resolveSafe(input:string):string {
 const target=path.resolve(input.startsWith("/")?input:path.join(roots[0]??process.cwd(),input));
 if(!roots.some(root=>target===root||target.startsWith(root+path.sep))) throw new Error("Path is outside configured workspace roots");
 return target;
}
function result(value:unknown){return {content:[{type:"text" as const,text:typeof value==="string"?value:JSON.stringify(value,null,2)}]};}
async function git(cwd:string,args:string[]):Promise‹string›{
 const safe=resolveSafe(cwd); const {stdout}=await execFileAsync("git",args,{cwd:safe,maxBuffer:2*1024*1024}); return stdout;
}
async function github(apiPath:string):Promise‹unknown›{
 const token=process.env.GITHUB_TOKEN;if(!token)throw new Error("GITHUB_TOKEN is not configured");
 const response=await fetch("https://api.github.com"+apiPath,{headers:{authorization:"Bearer "+token,accept:"application/vnd.github+json","x-github-api-version":"2022-11-28"}});
 if(!response.ok)throw new Error(`GitHub API ${response.status}: ${await response.text()}`);return response.json();
}
export function registerWorkspaceTools(server:McpServer):void {
 server.tool("workspace_roots","List configured filesystem workspace roots",{},async()=>result(roots));
 server.tool("fs_list","List entries within an allowed workspace",{path:z.string().default(".")},async({path:p})=>{
  const entries=await fs.readdir(resolveSafe(p),{withFileTypes:true});return result(entries.map(e=>({name:e.name,type:e.isDirectory()?"directory":"file"})));
 });
 server.tool("fs_read","Read a UTF-8 file up to 1 MiB",{path:z.string()},async({path:p})=>{
  const target=resolveSafe(p);const stat=await fs.stat(target);if(!stat.isFile()||stat.size>1048576)throw new Error("Only files up to 1 MiB can be read");return result(await fs.readFile(target,"utf8"));
 });
 server.tool("fs_write","Create/replace a UTF-8 file; disabled by default",{path:z.string(),content:z.string()},async({path:p,content})=>{
  if(!writesEnabled)throw new Error("Writes disabled; set TRT_ENABLE_WRITES=true after reviewing security");const target=resolveSafe(p);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,content,"utf8");return result({written:target,bytes:Buffer.byteLength(content)});
 });
 server.tool("git_status","Show repository status",{repo:z.string()},async({repo})=>result(await git(repo,["status","--short","--branch"])));
 server.tool("git_diff","Show git diff",{repo:z.string(),staged:z.boolean().default(false)},async({repo,staged})=>result(await git(repo,staged?["diff","--cached"]:["diff"])));
 server.tool("git_log","Show recent commits",{repo:z.string(),limit:z.number().int().min(1).max(50).default(10)},async({repo,limit})=>result(await git(repo,["log","-n",String(limit),"--oneline","--decorate"])));
 server.tool("git_commit","Commit all changes; disabled by default",{repo:z.string(),message:z.string().min(1)},async({repo,message})=>{
  if(!writesEnabled)throw new Error("Git writes disabled; set TRT_ENABLE_WRITES=true");await git(repo,["add","-A"]);return result(await git(repo,["commit","-m",message]));
 });
 server.tool("github_repo_info","Get repository metadata",{owner:z.string().default(process.env.GITHUB_OWNER??""),repo:z.string()},async({owner,repo})=>{
  if(!owner)throw new Error("Set GITHUB_OWNER or provide owner");return result(await github(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`));
 });
 server.tool("github_list_repos","List repositories for configured owner",{owner:z.string().default(process.env.GITHUB_OWNER??"")},async({owner})=>{
  if(!owner)throw new Error("Set GITHUB_OWNER");return result(await github(`/users/${encodeURIComponent(owner)}/repos?per_page=100&sort=updated`));
 });
}

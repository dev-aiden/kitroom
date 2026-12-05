// Finds managed MCP servers that cannot start: a stdio command that is not on
// PATH or a file that does not exist, or an HTTP/SSE URL that is not http(s).
// Nothing is executed; commands are only looked up on disk.
import { stat } from "node:fs/promises";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import type { ManagedMcpServer } from "@kitroom/model";

export type McpProblemKind = "command-not-found" | "file-not-found" | "bad-url";

export interface McpProblem {
  name: string;
  kind: McpProblemKind;
}

export interface McpCheckEnv {
  PATH?: string;
  PATHEXT?: string;
  /** Project folder for project-scope servers (relative commands resolve here). Empty for global. */
  project: string;
  platform?: NodeJS.Platform;
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

function extensions(env: McpCheckEnv, name: string): string[] {
  if ((env.platform ?? process.platform) !== "win32") return [""];
  const exts = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  // A name that already has an extension ("node.exe") is tried as it is too.
  return ["", ...exts.filter((e) => !name.toLowerCase().endsWith(e.toLowerCase()))];
}

async function onPath(name: string, env: McpCheckEnv): Promise<boolean> {
  const dirs = (env.PATH ?? "").split(delimiter).filter(Boolean);
  for (const d of dirs) for (const ext of extensions(env, name)) if (await isFile(join(d, name + ext))) return true;
  return false;
}

async function commandProblem(server: ManagedMcpServer, env: McpCheckEnv): Promise<McpProblemKind | null> {
  const command = server.command?.trim();
  // Variables, ~ and cwd-relative paths depend on how the tool starts the server: not judged.
  if (!command || command.includes("$") || command.startsWith("~") || command.includes("%")) return null;
  if (isAbsolute(command)) return (await isFile(command)) || (await anyExt(command, env)) ? null : "file-not-found";
  if (/[\\/]/.test(command)) {
    if (!env.project || server.codexExtra?.cwd !== undefined) return null;
    const full = resolve(env.project, command);
    return (await isFile(full)) || (await anyExt(full, env)) ? null : "file-not-found";
  }
  return (await onPath(command, env)) ? null : "command-not-found";
}

async function anyExt(path: string, env: McpCheckEnv): Promise<boolean> {
  for (const ext of extensions(env, path)) if (ext && (await isFile(path + ext))) return true;
  return false;
}

function urlProblem(server: ManagedMcpServer): McpProblemKind | null {
  const url = server.url?.trim();
  if (!url || url.includes("${")) return null;
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? null : "bad-url";
  } catch {
    return "bad-url";
  }
}

export async function checkMcpServers(servers: ManagedMcpServer[], env: McpCheckEnv): Promise<McpProblem[]> {
  const out: McpProblem[] = [];
  for (const s of servers) {
    const kind = s.transport === "stdio" ? await commandProblem(s, env) : urlProblem(s);
    if (kind) out.push({ name: s.name, kind });
  }
  return out;
}

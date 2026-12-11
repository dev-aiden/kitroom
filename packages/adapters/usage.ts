// How often MCP servers and skills were used (#46), counted from the CLIs' own
// session logs on this computer. Only on the user's request, read only, and
// nothing is kept: each line that may hold a tool call is parsed for the
// tool's name and dropped. Arguments, prompts and answers are never kept or
// returned. Login, token and auth files are not read.
//
// The log formats are not documented by either tool (`verified: false`): a
// file that does not look like one is counted as unreadable, never as "unused".
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { claudePaths } from "./claude/paths";
import { codexPaths } from "./codex/paths";
import type { PathContext } from "./types";

export interface UsageEntry {
  name: string;
  count: number;
  /** ISO time of the last use, when the log has one. */
  last?: string;
}

export interface ToolUsage {
  tool: "claude" | "codex";
  /** Log files read. */
  files: number;
  /** Files with no line Kitroom could read. */
  unreadable: number;
  mcp: UsageEntry[];
  /** null: this tool's logs do not show skill use. */
  skills: UsageEntry[] | null;
}

export interface UsageReport {
  days: number;
  /** Logs changed since then were read. */
  since: string;
  /** "project": only sessions started in the current project. */
  scope: "global" | "project";
  tools: ToolUsage[];
  /** The file limit was reached; older files were left out. */
  truncated: boolean;
  verified: false;
}

const MAX_FILES = 5000;
const MAX_LINE = 4 * 1024 * 1024;

/** Claude Code names a project's transcript folder after its path, with every other character as "-". */
export function claudeProjectFolder(project: string): string {
  return project.replace(/[^A-Za-z0-9]/g, "-");
}

/** `mcp__<server>__<tool>` → server. */
export function mcpServerOf(toolName: string): string | null {
  const m = /^mcp__(.+?)__./.exec(toolName);
  return m ? m[1]! : null;
}

async function jsonlFiles(dir: string, since: number, out: { path: string; mtime: number }[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await jsonlFiles(p, since, out);
    else if (e.isFile() && e.name.endsWith(".jsonl")) {
      const s = await stat(p).catch(() => null);
      if (s && s.mtimeMs >= since) out.push({ path: p, mtime: s.mtimeMs });
    }
  }
}

class Counter {
  private map = new Map<string, UsageEntry>();
  add(name: string, at?: string) {
    const e = this.map.get(name) ?? { name, count: 0 };
    e.count++;
    if (at && (!e.last || at > e.last)) e.last = at;
    this.map.set(name, e);
  }
  list(): UsageEntry[] {
    return [...this.map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }
}

/** Calls `onLine` with each parsed line that contains one of `needles`; returns false when no line parsed. */
async function eachLine(file: string, needles: string[], onLine: (v: Record<string, unknown>) => boolean | void): Promise<boolean> {
  const rl = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  let parsed = false;
  try {
    for await (const line of rl) {
      if (line.length > MAX_LINE || !needles.some((n) => line.includes(n))) continue;
      let v: unknown;
      try {
        v = JSON.parse(line);
      } catch {
        continue;
      }
      if (!v || typeof v !== "object") continue;
      parsed = true;
      if (onLine(v as Record<string, unknown>) === false) break;
    }
  } catch {
    return parsed;
  } finally {
    rl.close();
  }
  return parsed;
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

async function claudeUsage(ctx: PathContext, since: number, project: boolean, budget: { left: number }): Promise<ToolUsage> {
  const root = claudePaths(ctx).global.transcriptsDir;
  const files: { path: string; mtime: number }[] = [];
  await jsonlFiles(project ? join(root, claudeProjectFolder(ctx.project)) : root, since, files);
  const mcp = new Counter();
  const skills = new Counter();
  const result: ToolUsage = { tool: "claude", files: 0, unreadable: 0, mcp: [], skills: [] };
  for (const f of files.sort((a, b) => b.mtime - a.mtime)) {
    if (budget.left-- <= 0) break;
    result.files++;
    const ok = await eachLine(f.path, ['"tool_use"', '"type":"user"', '"type":"assistant"'], (v) => {
      const content = obj(v.message)?.content;
      if (!Array.isArray(content)) return;
      const at = str(v.timestamp);
      for (const c of content) {
        const block = obj(c);
        if (block?.type !== "tool_use") continue;
        const name = str(block.name);
        if (!name) continue;
        const server = mcpServerOf(name);
        if (server) mcp.add(server, at);
        else if (name === "Skill") {
          const input = obj(block.input);
          const skill = str(input?.skill) ?? str(input?.command);
          if (skill) skills.add(skill.replace(/^\//, ""), at);
        }
      }
    });
    if (!ok) result.unreadable++;
  }
  result.mcp = mcp.list();
  result.skills = skills.list();
  return result;
}

async function codexUsage(ctx: PathContext, since: number, project: boolean, budget: { left: number }): Promise<ToolUsage> {
  const files: { path: string; mtime: number }[] = [];
  await jsonlFiles(codexPaths(ctx).global.sessionsDir, since, files);
  const mcp = new Counter();
  const result: ToolUsage = { tool: "codex", files: 0, unreadable: 0, mcp: [], skills: null };
  for (const f of files.sort((a, b) => b.mtime - a.mtime)) {
    if (budget.left-- <= 0) break;
    // One session: MCP calls show as `mcp_tool_call_end` events, or (other
    // versions) as function calls named `mcp__<server>__<tool>`. Prefer the events.
    const events = new Counter();
    const calls = new Counter();
    let cwd: string | undefined;
    const ok = await eachLine(f.path, ["session_meta", "mcp_tool_call_end", "function_call"], (v) => {
      const payload = obj(v.payload);
      if (!payload) return;
      const at = str(v.timestamp);
      if (v.type === "session_meta") {
        cwd = str(payload.cwd);
        if (project && cwd !== undefined && cwd !== ctx.project) return false;
      } else if (payload.type === "mcp_tool_call_end") {
        const server = str(obj(payload.invocation)?.server);
        if (server) events.add(server, at);
      } else if (payload.type === "function_call") {
        const server = mcpServerOf(str(payload.name) ?? "");
        if (server) calls.add(server, at);
      }
    });
    if (project && cwd !== ctx.project) continue;
    result.files++;
    if (!ok) {
      result.unreadable++;
      continue;
    }
    for (const e of (events.list().length ? events : calls).list()) {
      for (let i = 0; i < e.count; i++) mcp.add(e.name, e.last);
    }
  }
  result.mcp = mcp.list();
  return result;
}

/** Counts MCP server and skill use in the last `days` days for the scope (`ctx.project` set: that project only). */
export async function readUsage(ctx: PathContext, scope: "global" | "project", days = 30): Promise<UsageReport> {
  if (scope === "project" && !ctx.project) throw new Error("Choose a project first.");
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  const budget = { left: MAX_FILES };
  const project = scope === "project";
  const tools = [await claudeUsage(ctx, since, project, budget), await codexUsage(ctx, since, project, budget)];
  return { days, since: new Date(since).toISOString(), scope, tools, truncated: budget.left < 0, verified: false };
}

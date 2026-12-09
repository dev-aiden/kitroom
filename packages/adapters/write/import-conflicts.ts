// Same-named items that Claude Code and Codex had with different content when
// Kitroom imported them (#39). The import keeps Claude Code's version; until the
// first apply writes the Codex side, the user can compare both and pick one.
//
// Worked out from the disk each time, no extra state: an item is listed while
// both tool files exist, differ, and Kitroom has not written the Codex side yet.
// MCP values are masked before they leave this module.
import { MASK, maskArgs, maskUrl, type ManagedMcpServer, type McpServer, type ToolId } from "@kitroom/model";
import { claudePaths } from "../claude/paths";
import { readClaude } from "../claude/read";
import { codexPaths } from "../codex/paths";
import { readCodex } from "../codex/read";
import { Reader } from "../shared/read-utils";
import type { PathContext } from "../types";
import { claudeDefFromRead, sameDef, toClaudeDef } from "./claude-mcp";
import { readManagedMcp, readManagedRule, saveManagedRule, writeManagedMcp } from "./config-store";
import { listAgents, listSkills, readState, writeAgent, writeSkill } from "./store";

export type ConflictKind = "agent" | "skill" | "rule" | "mcp";

export interface ImportConflict {
  kind: ConflictKind;
  /** Item name ("AGENTS.md" for the rule). */
  name: string;
  /** Each tool's version as text for a diff (MCP values masked). */
  claude: string;
  codex: string;
  /** Which version Kitroom holds now; null when edited in Kitroom since (then not listed). */
  using: ToolId;
}

const scopeOf = (ctx: PathContext) => (ctx.project ? "project" : "global");
const asText = (description: string | undefined, body: string) => `description: ${(description ?? "").trim()}\n\n${body.trim()}\n`;
const same = (a: { description?: string; body: string }, b: { description?: string; body: string }) =>
  a.body.trim() === b.body.trim() && (a.description ?? "").trim() === (b.description ?? "").trim();

function mcpText(s: McpServer, other: McpServer): string {
  const masked = (r: Record<string, string> | undefined, o: Record<string, string> | undefined) =>
    r && Object.fromEntries(Object.entries(r).map(([k, v]) => [k, o?.[k] === v ? MASK : `${MASK} (differs)`]));
  const def = claudeDefFromRead({ ...s, args: maskArgs(s.args), url: maskUrl(s.url), env: masked(s.env, other.env), headers: masked(s.headers, other.headers) });
  return `${JSON.stringify(def, null, 2)}\n`;
}

const sameMcp = (m: ManagedMcpServer, s: McpServer) => sameDef(toClaudeDef(m), claudeDefFromRead(s));

interface Found {
  conflict: ImportConflict;
  /** Sets the managed item to one tool's version. */
  use(tool: ToolId): Promise<void>;
}

async function find(ctx: PathContext): Promise<Found[]> {
  const scope = scopeOf(ctx);
  const state = await readState(ctx);
  const written = (path: string) => path in state.managed;
  const [claude, codex] = await Promise.all([readClaude(ctx), readCodex(ctx)]);
  const out: Found[] = [];

  const both = <T extends { name: string; source: { scope: string; path: string } }>(a: T[], b: T[]) =>
    a.filter((x) => x.source.scope === scope).flatMap((x) => {
      const y = b.find((z) => z.source.scope === scope && z.name === x.name);
      return y && !written(y.source.path) ? [[x, y] as const] : [];
    });

  const agents = await listAgents(ctx);
  for (const [c, x] of both(claude.agents, codex.agents)) {
    const m = agents.find((a) => a.name === c.name);
    if (!m || !m.targets.includes("claude") || !m.targets.includes("codex") || same(c, x)) continue;
    const using: ToolId | null = same(m, c) ? "claude" : same(m, x) ? "codex" : null;
    if (!using) continue;
    out.push({
      conflict: { kind: "agent", name: m.name, claude: asText(c.description, c.body), codex: asText(x.description, x.body), using },
      use: async (tool) => {
        const v = tool === "claude" ? c : x;
        await writeAgent(ctx, { ...m, description: (v.description ?? "").trim() || m.description, body: v.body }, m.name);
      },
    });
  }

  const skills = await listSkills(ctx);
  for (const [c, x] of both(claude.skills, codex.skills)) {
    const m = skills.find((s) => s.name === c.name);
    if (!m || !m.targets.includes("claude") || !m.targets.includes("codex") || same(c, x)) continue;
    const using: ToolId | null = same(m, c) ? "claude" : same(m, x) ? "codex" : null;
    if (!using) continue;
    out.push({
      conflict: { kind: "skill", name: m.name, claude: asText(c.description, c.body), codex: asText(x.description, x.body), using },
      use: async (tool) => {
        const v = tool === "claude" ? c : x;
        await writeSkill(ctx, { ...m, description: (v.description ?? "").trim() || m.description, body: v.body }, m.name);
      },
    });
  }

  const rule = await readManagedRule(ctx);
  const codexRule = codexPaths(ctx)[scope].rulesFile;
  if (rule && rule.targets.includes("claude") && rule.targets.includes("codex") && !written(codexRule)) {
    const r = new Reader();
    const c = await r.text(claudePaths(ctx)[scope].rulesFile);
    const x = await r.text(codexRule);
    const using: ToolId | null = rule.body === c ? "claude" : rule.body === x ? "codex" : null;
    if (c !== null && x !== null && c !== x && using) {
      out.push({
        conflict: { kind: "rule", name: "AGENTS.md", claude: c, codex: x, using },
        use: async (tool) => {
          await saveManagedRule(ctx, { ...rule, body: tool === "claude" ? c : x });
        },
      });
    }
  }

  const mcp = await readManagedMcp(ctx);
  const codexConfig = codexPaths(ctx)[scope].config;
  if (mcp && !(codexConfig in state.parts) && !written(codexConfig)) {
    for (const [c, x] of both(claude.mcpServers, codex.mcpServers)) {
      const m = mcp.find((s) => s.name === c.name);
      if (!m || !m.targets.includes("claude") || !m.targets.includes("codex") || sameDef(claudeDefFromRead(c), claudeDefFromRead(x))) continue;
      const using: ToolId | null = sameMcp(m, c) ? "claude" : sameMcp(m, x) ? "codex" : null;
      if (!using) continue;
      out.push({
        conflict: { kind: "mcp", name: m.name, claude: mcpText(c, x), codex: mcpText(x, c), using },
        use: async (tool) => {
          const v = tool === "claude" ? c : x;
          const next: ManagedMcpServer = { ...m, transport: v.transport, command: v.command, args: v.args, env: v.env, url: v.url, headers: v.headers };
          const list = (await readManagedMcp(ctx)) ?? [];
          await writeManagedMcp(ctx, list.map((s) => (s.name === m.name ? next : s)));
        },
      });
    }
  }
  return out;
}

/** Items imported with Claude Code's version while Codex had another, not applied yet. */
export async function listImportConflicts(ctx: PathContext): Promise<ImportConflict[]> {
  return (await find(ctx)).map((f) => f.conflict);
}

/** Uses one tool's version for a listed item. Only Kitroom's list changes; the next apply writes both tools. */
export async function resolveImportConflict(ctx: PathContext, kind: ConflictKind, name: string, tool: ToolId): Promise<void> {
  if (tool !== "claude" && tool !== "codex") throw new Error("Unknown tool.");
  const hit = (await find(ctx)).find((f) => f.conflict.kind === kind && f.conflict.name === name);
  if (!hit) throw new Error("This item no longer differs between the tools.");
  await hit.use(tool);
}

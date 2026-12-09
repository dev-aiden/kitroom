// Differences between Claude Code and Codex in one scope (#38): how many agents,
// skills and MCP servers each tool ends up with, the rule, and the items only
// one of them has. "Has" means what the next apply leaves: Kitroom's items by
// their targets, plus the tool's own files Kitroom does not manage.
//
// Matching only adds the other tool to an item's targets (importing it first
// when Kitroom does not manage it yet); the tools change on the next apply.
import type { ToolId } from "@kitroom/model";
import { claudePaths } from "../claude/paths";
import { readClaude } from "../claude/read";
import { codexPaths } from "../codex/paths";
import { readCodex } from "../codex/read";
import { Reader } from "../shared/read-utils";
import type { PathContext } from "../types";
import { readManagedMcp, readManagedRule, saveManagedRule, writeManagedMcp } from "./config-store";
import { importAgents, importMcp, importRule, importSkills, type ImportSkipReason } from "./import";
import { listAgents, listSkills, writeAgent, writeSkill } from "./store";

export type ParityKind = "agent" | "skill" | "rule" | "mcp";
const TOOLS = ["claude", "codex"] as const;
type Tool = (typeof TOOLS)[number];

export interface ParityItem {
  name: string;
  /** The only tool that has it. */
  tool: Tool;
  /** Kitroom manages it (false: only the tool's own file). */
  managed: boolean;
}

export interface ParityGroup {
  kind: ParityKind;
  counts: Record<Tool, number>;
  only: ParityItem[];
}

const other = (t: Tool): Tool => (t === "claude" ? "codex" : "claude");

interface Entry {
  name: string;
  has: Set<Tool>;
  managed: boolean;
}

function group(kind: ParityKind, entries: Entry[]): ParityGroup {
  const counts = { claude: 0, codex: 0 };
  const only: ParityItem[] = [];
  for (const e of entries) {
    for (const t of e.has) counts[t]++;
    if (e.has.size === 1) only.push({ name: e.name, tool: [...e.has][0]!, managed: e.managed });
  }
  only.sort((a, b) => a.name.localeCompare(b.name));
  return { kind, counts, only };
}

function merge(managed: { name: string; targets: string[] }[], files: Record<Tool, string[]>): Entry[] {
  const out = new Map<string, Entry>();
  for (const m of managed) {
    out.set(m.name.toLowerCase(), { name: m.name, has: new Set(m.targets.filter((t): t is Tool => t === "claude" || t === "codex")), managed: true });
  }
  for (const t of TOOLS) {
    for (const name of files[t]) {
      const key = name.toLowerCase();
      const e = out.get(key);
      if (e?.managed) continue;
      if (e) e.has.add(t);
      else out.set(key, { name, has: new Set([t]), managed: false });
    }
  }
  return [...out.values()].filter((e) => e.has.size > 0);
}

export async function parityReport(ctx: PathContext): Promise<ParityGroup[]> {
  const scope = ctx.project ? "project" : "global";
  const [claude, codex] = await Promise.all([readClaude(ctx), readCodex(ctx)]);
  const legacy = codexPaths(ctx).global.legacySkillsDir;
  const names = <T extends { name: string; source: { scope: string; path: string } }>(list: T[], keep: (x: T) => boolean = () => true) =>
    list.filter((x) => x.source.scope === scope && keep(x)).map((x) => x.name);

  const agents = merge(await listAgents(ctx), { claude: names(claude.agents), codex: names(codex.agents) });
  const skills = merge(await listSkills(ctx), {
    claude: names(claude.skills, (s) => s.extra.managedBy !== "claude.ai"),
    codex: names(codex.skills, (s) => !s.source.path.startsWith(legacy)),
  });
  const mcp = merge((await readManagedMcp(ctx)) ?? [], { claude: names(claude.mcpServers), codex: names(codex.mcpServers) });

  const rule = await readManagedRule(ctx);
  let ruleEntries: Entry[];
  if (rule) ruleEntries = merge([{ name: "rule", targets: rule.targets }], { claude: [], codex: [] });
  else {
    const r = new Reader();
    const files = {
      claude: (await r.text(claudePaths(ctx)[scope].rulesFile)) !== null ? ["rule"] : [],
      codex: (await r.text(codexPaths(ctx)[scope].rulesFile)) !== null ? ["rule"] : [],
    };
    ruleEntries = merge([], files);
  }
  return [group("agent", agents), group("skill", skills), group("rule", ruleEntries), group("mcp", mcp)];
}

export class ParityError extends Error {
  constructor(readonly reason: ImportSkipReason | "not-found") {
    super(`Could not match this item (${reason}).`);
  }
}

/** Adds the tool that is missing an item to its targets, importing the item first when needed. */
export async function matchParity(ctx: PathContext, kind: ParityKind, name: string): Promise<void> {
  const hit = (await parityReport(ctx)).find((g) => g.kind === kind)?.only.find((i) => i.name === name);
  if (!hit) throw new ParityError("not-found");
  const add = other(hit.tool);
  const withTool = (targets: string[]) => [...new Set([...targets, add])] as ToolId[];

  if (kind === "agent" || kind === "skill") {
    if (!hit.managed) {
      const r = await (kind === "agent" ? importAgents : importSkills)(ctx, { name, tool: hit.tool });
      const skipped = r.skipped.find((s) => s.name === name);
      if (skipped) throw new ParityError(skipped.reason);
    }
    if (kind === "agent") {
      const a = (await listAgents(ctx)).find((x) => x.name === name);
      if (!a) throw new ParityError("not-found");
      await writeAgent(ctx, { ...a, targets: withTool(a.targets) }, a.name);
    } else {
      const s = (await listSkills(ctx)).find((x) => x.name === name);
      if (!s) throw new ParityError("not-found");
      await writeSkill(ctx, { ...s, targets: withTool(s.targets) }, s.name);
    }
    return;
  }
  if (kind === "rule") {
    // importRule already targets both tools.
    if (!hit.managed) await importRule(ctx);
    const rule = await readManagedRule(ctx);
    if (!rule) throw new ParityError("not-found");
    await saveManagedRule(ctx, { ...rule, targets: withTool(rule.targets) });
    return;
  }
  // MCP: applying replaces each tool's whole list, so bring every server in first.
  if (!hit.managed) await importMcp(ctx);
  const list = (await readManagedMcp(ctx)) ?? [];
  if (!list.some((s) => s.name === name)) throw new ParityError("not-found");
  await writeManagedMcp(
    ctx,
    list.map((s) => (s.name === name ? { ...s, targets: withTool(s.targets) } : s)),
  );
}

// Where skills, agents and MCP servers are in effect (#8, #9), read from the tools'
// own files, not from Kitroom's lists, so items added outside Kitroom count too.
//
// - projectReach: one project, with everything each tool sees there (global,
//   project and local items, and Claude Code plugins enabled there) and where each
//   comes from.
// - itemPlaces: one item by name, and the places (global and each project Kitroom
//   knows) where a tool has it.
//
// Names, places and on/off only: MCP definitions never leave this module. When two
// places have the same name, both are listed; which one the tool uses is not
// guessed.
import { readdir, readFile, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { Scope, ToolConfig, ToolId } from "@kitroom/model";
import { readAntigravity } from "./antigravity/read";
import { readClaude } from "./claude/read";
import type { PluginReport } from "./claude-plugins";
import { samePath } from "./claude-plugin-actions";
import { readCodex } from "./codex/read";
import { readCopilot } from "./copilot/read";
import type { PathContext } from "./types";
import { readManagedMcp } from "./write/config-store";
import { forgeHome, listAgents, listSkills } from "./write/store";

export type ReachKind = "skill" | "agent" | "mcp";
export type ReachFrom = Scope | "plugin";

export interface ReachItem {
  kind: ReachKind;
  name: string;
  tool: ToolId;
  from: ReachFrom;
  /** For `plugin`: the plugin id (`name@marketplace`). */
  plugin?: string;
  /** False for an MCP server turned off where it is defined. */
  enabled: boolean;
  /** Kitroom manages an item of this name for this tool at that place. */
  kitroom: boolean;
}

export interface ProjectReach {
  project: string;
  items: ReachItem[];
  /** Claude Code plugins could not be read (CLI missing or failed). */
  pluginError?: string;
}

export interface ItemPlace {
  /** null for the global place. */
  project: string | null;
  tool: ToolId;
  from: Scope;
  enabled: boolean;
  kitroom: boolean;
}

const READ: Record<ToolId, (ctx: PathContext) => Promise<ToolConfig>> = {
  claude: readClaude,
  codex: readCodex,
  copilot: readCopilot,
  antigravity: readAntigravity,
};

const MAX_PROJECTS = 50;

/** Project folders Kitroom keeps lists for (`~/.kitroom/projects/*\/project.json`) that still exist. */
export async function knownProjects(ctx: PathContext): Promise<string[]> {
  const root = join(forgeHome(ctx), "projects");
  const ids = await readdir(root).catch(() => [] as string[]);
  const out = new Set<string>();
  for (const id of ids.sort()) {
    if (out.size >= MAX_PROJECTS) break;
    try {
      const raw = JSON.parse(await readFile(join(root, id, "project.json"), "utf8")) as { path?: unknown };
      if (typeof raw.path !== "string" || !isAbsolute(raw.path)) continue;
      if ((await stat(raw.path)).isDirectory()) out.add(raw.path);
    } catch {
      // Not a project folder, or the project is gone.
    }
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

interface Managed {
  skills: Map<string, ToolId[]>;
  agents: Map<string, ToolId[]>;
  mcp: Map<string, ToolId[]>;
}

async function managed(ctx: PathContext): Promise<Managed> {
  const [skills, agents, mcp] = await Promise.all([listSkills(ctx).catch(() => []), listAgents(ctx).catch(() => []), readManagedMcp(ctx).catch(() => null)]);
  return {
    skills: new Map(skills.map((s) => [s.name, s.targets])),
    agents: new Map(agents.map((a) => [a.name, a.targets])),
    mcp: new Map((mcp ?? []).map((m) => [m.name, m.targets])),
  };
}

function isManaged(m: Managed, kind: ReachKind, name: string, tool: ToolId): boolean {
  const map = kind === "skill" ? m.skills : kind === "agent" ? m.agents : m.mcp;
  return map.get(name)?.includes(tool) ?? false;
}

function itemsOf(config: ToolConfig): { kind: ReachKind; name: string; scope: Scope; enabled: boolean }[] {
  return [
    ...config.skills.map((s) => ({ kind: "skill" as const, name: s.name, scope: s.source.scope, enabled: true })),
    ...config.agents.map((a) => ({ kind: "agent" as const, name: a.name, scope: a.source.scope, enabled: true })),
    ...config.mcpServers.map((m) => ({ kind: "mcp" as const, name: m.name, scope: m.source.scope, enabled: m.enabled })),
  ];
}

const KIND_ORDER: Record<ReachKind, number> = { skill: 0, agent: 1, mcp: 2 };
const FROM_ORDER: Record<ReachFrom, number> = { global: 0, project: 1, local: 2, plugin: 3 };

function sortItems(items: ReachItem[]): ReachItem[] {
  return items.sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.name.localeCompare(b.name) || a.tool.localeCompare(b.tool) || FROM_ORDER[a.from] - FROM_ORDER[b.from],
  );
}

/**
 * Everything each tool sees in `project`, with where it comes from. `plugins` is
 * Claude Code's plugin list read in that project, or an error when it could not be
 * read; plugins are then left out.
 */
export async function projectReach(
  home: string,
  env: PathContext["env"],
  project: string,
  tools: ToolId[],
  plugins: PluginReport | { error: string } | null,
): Promise<ProjectReach> {
  const ctx: PathContext = { home, project, env };
  const [mGlobal, mProject] = await Promise.all([managed({ ...ctx, project: "" }), managed(ctx)]);
  const items: ReachItem[] = [];
  for (const tool of tools) {
    const config = await READ[tool](ctx).catch(() => null);
    if (!config) continue;
    for (const i of itemsOf(config)) {
      // Kitroom's project lists write project files only; local items are never Kitroom's.
      const m = i.scope === "global" ? mGlobal : i.scope === "project" ? mProject : null;
      items.push({ kind: i.kind, name: i.name, tool, from: i.scope, enabled: i.enabled, kitroom: m ? isManaged(m, i.kind, i.name, tool) : false });
    }
  }
  let pluginError: string | undefined;
  if (plugins && "error" in plugins) pluginError = plugins.error;
  else if (plugins && tools.includes("claude")) {
    for (const p of plugins.plugins) {
      if (!p.enabled || !appliesHere(p, project)) continue;
      const add = (kind: ReachKind, names: string[]) => {
        for (const n of names) items.push({ kind, name: `${p.name}:${n}`, tool: "claude", from: "plugin", plugin: p.id, enabled: true, kitroom: false });
      };
      add("skill", p.components.skills);
      add("agent", p.components.agents);
      add("mcp", p.components.mcpServers);
    }
  }
  return { project, items: sortItems(items), pluginError };
}

/** A plugin installed for the user, by the organization or from claude.ai, or in this project. */
function appliesHere(p: PluginReport["plugins"][number], project: string): boolean {
  if (p.scope === "project" || p.scope === "local") return !!p.projectPath && samePath(p.projectPath, project);
  return p.scope === "user" || p.scope === "managed" || p.scope === "synced";
}

/**
 * The places where a tool has an item of this kind and name: global, and the
 * project and local items of each project in `projects`. Plugins are not included.
 */
export async function itemPlaces(home: string, env: PathContext["env"], projects: string[], tools: ToolId[], kind: ReachKind, name: string): Promise<ItemPlace[]> {
  const out: ItemPlace[] = [];
  const add = async (project: string, scopes: Scope[]) => {
    const ctx: PathContext = { home, project, env };
    const m = await managed(ctx);
    for (const tool of tools) {
      const config = await READ[tool](ctx).catch(() => null);
      if (!config) continue;
      for (const i of itemsOf(config)) {
        if (i.kind !== kind || i.name !== name || !scopes.includes(i.scope)) continue;
        out.push({ project: project || null, tool, from: i.scope, enabled: i.enabled, kitroom: i.scope === "local" ? false : isManaged(m, kind, name, tool) });
      }
    }
  };
  await add("", ["global"]);
  for (const project of projects.slice(0, MAX_PROJECTS)) await add(project, ["project", "local"]);
  return out;
}

/** Every item name seen globally or in the projects, per kind, for picking one. */
export async function reachNames(home: string, env: PathContext["env"], projects: string[], tools: ToolId[]): Promise<Record<ReachKind, string[]>> {
  const names: Record<ReachKind, Set<string>> = { skill: new Set(), agent: new Set(), mcp: new Set() };
  for (const project of ["", ...projects.slice(0, MAX_PROJECTS)]) {
    const ctx: PathContext = { home, project, env };
    for (const tool of tools) {
      const config = await READ[tool](ctx).catch(() => null);
      if (!config) continue;
      for (const i of itemsOf(config)) if (project === "" ? i.scope === "global" : i.scope !== "global") names[i.kind].add(i.name);
    }
  }
  const sorted = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b));
  return { skill: sorted(names.skill), agent: sorted(names.agent), mcp: sorted(names.mcp) };
}

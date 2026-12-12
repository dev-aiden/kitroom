// Where skills, agents and MCP servers apply (#8, #9), read-only.
//
// Projects are the ones Kitroom manages settings for (~/.kitroom/projects/*/project.json,
// written the first time the project scope is used) plus any the caller adds
// (the project chosen now).
// For each of them, and for the global scope, the tools' own readers give the
// items at that scope, and the Claude Code plugin report gives the plugins that
// are on there (enabledPlugins resolved user < project < local, installs for
// the user or for that project). Only names leave this module.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ClaudePlugin, ScopeItemKind, ScopeMap, ScopePlace, ScopeRow, ToolConfig, ToolId } from "@kitroom/model";
import { readClaudePlugins } from "./claude/plugins";
import type { PathContext } from "./types";
import { forgeHome } from "./write/store";

type Reader = (ctx: PathContext) => Promise<ToolConfig>;

/** Folders of the projects Kitroom has opened, split into existing and gone. */
export async function knownProjects(ctx: PathContext): Promise<{ projects: string[]; missing: number }> {
  const dir = join(forgeHome(ctx), "projects");
  const ids = await readdir(dir).catch(() => [] as string[]);
  const projects: string[] = [];
  let missing = 0;
  for (const id of ids) {
    let path: unknown;
    try {
      path = (JSON.parse(await readFile(join(dir, id, "project.json"), "utf8")) as { path?: unknown }).path;
    } catch {
      continue;
    }
    if (typeof path !== "string" || !path) continue;
    if ((await stat(path).catch(() => null))?.isDirectory()) projects.push(path);
    else missing++;
  }
  return { projects: [...new Set(projects)].sort((a, b) => a.localeCompare(b)), missing };
}

/** A plugin is on in a context when settings turn it on and it is installed for the user or for that project. */
function pluginOn(p: ClaudePlugin, project: string): boolean {
  if (p.enabled?.value !== true) return false;
  return p.installs.some((i) => i.scope === "user" || i.scope === "managed" || (project !== "" && i.projectPath === project));
}

function pluginItems(p: ClaudePlugin): [ScopeItemKind, string][] {
  const c = p.components;
  if (!c) return [];
  const ns = p.name;
  return [
    ...c.skills.map((s): [ScopeItemKind, string] => ["skill", `${ns}:${s}`]),
    ...c.agents.map((s): [ScopeItemKind, string] => ["agent", `${ns}:${s}`]),
    ...c.mcpServers.map((s): [ScopeItemKind, string] => ["mcp", `plugin:${ns}:${s}`]),
  ];
}

export async function buildScopeMap(
  ctx: PathContext,
  tools: ToolId[],
  readers: Partial<Record<ToolId, Reader>>,
  extraProjects: string[] = [],
): Promise<ScopeMap> {
  const known = await knownProjects(ctx);
  const missing = known.missing;
  const extra: string[] = [];
  for (const p of extraProjects) if ((await stat(p).catch(() => null))?.isDirectory()) extra.push(p);
  const projects = [...new Set([...known.projects, ...extra])].sort((a, b) => a.localeCompare(b));
  const rows = new Map<string, ScopeRow>();
  const row = (kind: ScopeItemKind, name: string) => {
    const key = `${kind}\0${name}`;
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { kind, name, global: [], projects: {} }));
    return r;
  };
  const add = (list: ScopePlace[], place: ScopePlace) => {
    if (!list.some((x) => x.tool === place.tool && x.via === place.via && x.plugin === place.plugin)) list.push(place);
  };

  const readItems = async (project: string) => {
    const out: { kind: ScopeItemKind; name: string; tool: ToolId; scope: string }[] = [];
    for (const tool of tools) {
      const read = readers[tool];
      if (!read) continue;
      const config = await read({ ...ctx, project });
      for (const [kind, list] of [["skill", config.skills], ["agent", config.agents], ["mcp", config.mcpServers]] as const) {
        for (const item of list) out.push({ kind, name: item.name, tool, scope: item.source.scope });
      }
    }
    return out;
  };

  // Global scope.
  for (const it of await readItems("")) {
    if (it.scope === "global") add(row(it.kind, it.name).global, { tool: it.tool, via: "global" });
  }
  const claude = tools.includes("claude");
  const globalPlugins = claude ? (await readClaudePlugins({ ...ctx, project: "" })).plugins : [];
  const onGlobally = new Set(globalPlugins.filter((p) => pluginOn(p, "")).map((p) => p.id));
  for (const p of globalPlugins) {
    if (!onGlobally.has(p.id)) continue;
    for (const [kind, name] of pluginItems(p)) add(row(kind, name).global, { tool: "claude", via: "plugin", plugin: p.id });
  }

  // Each project: only what it adds, or plugins it turns off.
  for (const project of projects) {
    const places = (kind: ScopeItemKind, name: string) => (row(kind, name).projects[project] ??= []);
    for (const it of await readItems(project)) {
      if (it.scope === "project" || it.scope === "local") add(places(it.kind, it.name), { tool: it.tool, via: it.scope });
    }
    if (!claude) continue;
    for (const p of (await readClaudePlugins({ ...ctx, project })).plugins) {
      const on = pluginOn(p, project);
      if (on === onGlobally.has(p.id)) continue;
      for (const [kind, name] of pluginItems(p)) add(places(kind, name), { tool: "claude", via: on ? "plugin" : "pluginOff", plugin: p.id });
    }
  }

  const KIND_ORDER: ScopeItemKind[] = ["skill", "agent", "mcp"];
  return {
    projects,
    missing,
    rows: [...rows.values()]
      .filter((r) => r.global.length || Object.keys(r.projects).length)
      .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.name.localeCompare(b.name)),
  };
}

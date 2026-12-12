// Installed Claude Code plugins and known marketplaces, read-only (#5).
//
// Sources (code.claude.com/docs/en/plugins/loading, plugins-reference):
//   <plugins root>/installed_plugins.json   each install: scope, installPath, version
//   <plugins root>/known_marketplaces.json  each marketplace: source, installLocation, lastUpdated, autoUpdate
//   settings.json `enabledPlugins`          "<name>@<marketplace>": true | false (user < project < local)
//   <installPath>/.claude-plugin/plugin.json and the standard folders, for what a plugin brings
//
// The docs name the record fields but not the files' exact shape, so both are
// read defensively. Only names are returned: no file contents, no MCP commands,
// env or headers. Install folders outside the plugins root are not opened.
// known_marketplaces_claudeai.json (claude.ai marketplaces) is not read.
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import type { ClaudeMarketplace, ClaudePlugin, ClaudePluginComponents, ClaudePluginInstall, ClaudePluginReport } from "@kitroom/model";
import { Reader } from "../shared/read-utils";
import type { PathContext } from "../types";
import { claudePaths } from "./paths";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const inside = (child: string, parent: string) => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};
const uniqSorted = (list: string[]) => [...new Set(list)].sort((a, b) => a.localeCompare(b));

/** `name@marketplace` → its parts (the last `@` splits them). */
export function splitPluginId(id: string): { name: string; marketplace: string } {
  const at = id.lastIndexOf("@");
  return at > 0 ? { name: id.slice(0, at), marketplace: id.slice(at + 1) } : { name: id, marketplace: "" };
}

function installsOf(v: unknown): ClaudePluginInstall[] {
  const list = Array.isArray(v) ? v : [v];
  const out: ClaudePluginInstall[] = [];
  for (const x of list) {
    if (!isObject(x) || !text(x.installPath)) continue;
    out.push({
      scope: text(x.scope) ?? "user",
      installPath: text(x.installPath)!,
      ...(text(x.version) ? { version: text(x.version) } : {}),
      ...(text(x.projectPath) ? { projectPath: text(x.projectPath) } : {}),
    });
  }
  return out;
}

/** Component paths from plugin.json: `./x` strings, alone or in a list. Paths leaving the plugin are dropped. */
function manifestPaths(v: unknown, root: string): string[] | undefined {
  const list = typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined;
  if (!list) return undefined;
  return list.map((p) => resolve(root, p)).filter((p) => inside(p, root));
}

async function mdNames(r: Reader, paths: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const p of paths) {
    if (extname(p) === ".md") {
      if ((await r.text(p)) !== null) out.push(basename(p, ".md"));
      continue;
    }
    for (const e of await r.entries(p)) if (e.isFile && e.name.endsWith(".md")) out.push(basename(e.name, ".md"));
  }
  return out;
}

async function skillNames(r: Reader, paths: string[], pluginName: string, root: string): Promise<string[]> {
  const out: string[] = [];
  for (const p of paths) {
    if ((await r.text(join(p, "SKILL.md"))) !== null) {
      out.push(p === root ? pluginName : basename(p));
      continue;
    }
    for (const e of await r.entries(p)) {
      if (e.isDir && (await r.text(join(e.path, "SKILL.md"))) !== null) out.push(e.name);
    }
  }
  return out;
}

/** Event names of a hooks file (`{ hooks: { Event: [...] } }`) or an inline hooks object. */
function hookEvents(v: unknown): string[] {
  const map = isObject(v) && isObject(v.hooks) ? v.hooks : v;
  return isObject(map) ? Object.keys(map) : [];
}

/** Server names of an .mcp.json (`{ mcpServers: {...} }`) or an inline map. */
function mcpNames(v: unknown): string[] {
  const map = isObject(v) && isObject(v.mcpServers) ? v.mcpServers : v;
  return isObject(map) ? Object.keys(map) : [];
}

async function componentsOf(r: Reader, root: string, manifest: Json, pluginName: string): Promise<ClaudePluginComponents> {
  const at = (p: string) => join(root, p);
  // skills: listed paths add to the default folder
  const skills = await skillNames(r, [at("skills"), ...(manifestPaths(manifest.skills, root) ?? [])], pluginName, root);
  // commands, agents, output styles: listed paths replace the default
  const commands = isObject(manifest.commands)
    ? Object.keys(manifest.commands)
    : await mdNames(r, manifestPaths(manifest.commands, root) ?? [at("commands")]);
  const agents = await mdNames(r, manifestPaths(manifest.agents, root) ?? [at("agents")]);
  const outputStyles = await mdNames(r, manifestPaths(manifest.outputStyles, root) ?? [at("output-styles")]);

  // hooks and MCP servers: merged with the default file
  const hooks = hookEvents(await r.json(at("hooks/hooks.json")));
  const mcpServers = mcpNames(await r.json(at(".mcp.json")));
  for (const item of Array.isArray(manifest.hooks) ? manifest.hooks : [manifest.hooks]) {
    if (typeof item === "string") {
      const p = manifestPaths(item, root)?.[0];
      if (p) hooks.push(...hookEvents(await r.json(p)));
    } else hooks.push(...hookEvents(item));
  }
  for (const item of Array.isArray(manifest.mcpServers) ? manifest.mcpServers : [manifest.mcpServers]) {
    if (typeof item === "string") {
      if (/^https:\/\//.test(item) || /\.(mcpb|dxt)$/i.test(item)) {
        mcpServers.push(basename(item).replace(/\.(mcpb|dxt)$/i, ""));
        continue;
      }
      const p = manifestPaths(item, root)?.[0];
      if (p) mcpServers.push(...mcpNames(await r.json(p)));
    } else mcpServers.push(...mcpNames(item));
  }

  return {
    skills: uniqSorted(skills),
    commands: uniqSorted(commands),
    agents: uniqSorted(agents),
    hooks: uniqSorted(hooks),
    mcpServers: uniqSorted(mcpServers),
    outputStyles: uniqSorted(outputStyles),
  };
}

/** A short source label. Credentials in a URL (`https://user:token@host`) and query strings are dropped. */
function sourceLabel(v: unknown): string {
  const raw = typeof v === "string" ? v : isObject(v) ? (text(v.repo) ?? text(v.url) ?? text(v.path) ?? text(v.source) ?? "") : "";
  return raw.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/i, "$1").replace(/\?.*$/, "");
}

/**
 * Plugins a marketplace's catalog lists (names and descriptions). Read only from
 * the copy Claude Code keeps under the plugins root, or from the folder the user
 * added as a local marketplace.
 */
async function catalogOf(r: Reader, m: Json, root: string): Promise<{ name: string; description?: string }[]> {
  const location = text(m.installLocation);
  if (!location) return [];
  const dir = resolve(location);
  const local = isObject(m.source) && m.source.source === "directory" && typeof m.source.path === "string" && resolve(m.source.path) === dir;
  if (!inside(dir, root) && !local) return [];
  const catalog = await r.json(join(dir, ".claude-plugin", "marketplace.json"));
  const list = isObject(catalog) && Array.isArray(catalog.plugins) ? catalog.plugins : [];
  const out: { name: string; description?: string }[] = [];
  for (const p of list) {
    if (!isObject(p) || !text(p.name)) continue;
    out.push({ name: text(p.name)!, ...(text(p.description) ? { description: text(p.description)!.slice(0, 300) } : {}) });
  }
  return out.slice(0, 500).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The source to add a known marketplace again (undo of removing it), or null
 * when it cannot be given back safely (credentials in the URL, unknown shape).
 */
export async function marketplaceSource(ctx: PathContext, name: string): Promise<string | null> {
  const r = new Reader();
  const known = await r.json(claudePaths(ctx).global.knownMarketplaces);
  const m = isObject(known) ? known[name] : undefined;
  if (!isObject(m) || !isObject(m.source)) return null;
  const s = m.source;
  const value = s.source === "github" ? text(s.repo) : s.source === "git" || s.source === "url" ? text(s.url) : s.source === "directory" || s.source === "file" ? text(s.path) : undefined;
  if (!value || /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*@/i.test(value)) return null;
  return value;
}

/** The enabledPlugins value that applies, from the highest settings file that names the plugin. */
async function enabledMap(r: Reader, ctx: PathContext): Promise<Map<string, ClaudePlugin["enabled"]>> {
  const paths = claudePaths(ctx);
  const files: ["user" | "project" | "local", string][] = [["user", paths.global.settings]];
  if (ctx.project) files.push(["project", paths.project.settings], ["local", paths.project.localSettings]);
  const out = new Map<string, ClaudePlugin["enabled"]>();
  for (const [from, path] of files) {
    const s = await r.json(path);
    if (!isObject(s) || !isObject(s.enabledPlugins)) continue;
    for (const [id, value] of Object.entries(s.enabledPlugins)) if (typeof value === "boolean") out.set(id, { value, from });
  }
  return out;
}

export async function readClaudePlugins(ctx: PathContext): Promise<ClaudePluginReport & { issues: Reader["issues"] }> {
  const r = new Reader();
  const g = claudePaths(ctx).global;
  const root = resolve(g.pluginsRoot);
  const enabled = await enabledMap(r, ctx);

  const installed = await r.json(g.installedPlugins);
  const records = isObject(installed) && isObject(installed.plugins) ? installed.plugins : {};
  const plugins: ClaudePlugin[] = [];
  for (const [id, value] of Object.entries(records)) {
    const installs = installsOf(value);
    if (!installs.length) continue;
    const { name, marketplace } = splitPluginId(id);
    const plugin: ClaudePlugin = { id, name, marketplace, installs, enabled: enabled.get(id) ?? null, components: null };
    // The newest install (last listed) describes the plugin.
    const dir = resolve(installs[installs.length - 1]!.installPath);
    if (!inside(dir, root)) plugin.problem = "outside";
    else if (!(await r.entries(dir)).length) plugin.problem = "missing";
    else {
      const m = await r.json(join(dir, ".claude-plugin", "plugin.json"));
      const manifest = isObject(m) ? m : {};
      if (text(manifest.description)) plugin.description = text(manifest.description);
      const version = text(manifest.version) ?? installs[installs.length - 1]!.version;
      if (version) plugin.version = version;
      plugin.components = await componentsOf(r, dir, manifest, text(manifest.name) ?? name);
    }
    plugins.push(plugin);
  }
  plugins.sort((a, b) => a.id.localeCompare(b.id));

  const known = await r.json(g.knownMarketplaces);
  const marketplaces: ClaudeMarketplace[] = [];
  for (const [name, v] of Object.entries(isObject(known) ? known : {})) {
    if (!isObject(v)) continue;
    marketplaces.push({
      name,
      source: sourceLabel(v.source),
      ...(text(v.lastUpdated) ? { lastUpdated: text(v.lastUpdated) } : {}),
      ...(typeof v.autoUpdate === "boolean" ? { autoUpdate: v.autoUpdate } : {}),
      installed: plugins.filter((p) => p.marketplace === name).length,
      available: await catalogOf(r, v, root),
    });
  }
  marketplaces.sort((a, b) => a.name.localeCompare(b.name));

  return { root, plugins, marketplaces, issues: r.issues };
}

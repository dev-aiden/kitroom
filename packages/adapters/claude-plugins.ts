// Claude Code plugins and marketplaces, read-only (#5).
//
// The list comes from the official CLI (`claude plugin list --json`,
// `claude plugin marketplace list --json`), whose JSON output is documented, rather
// than from Claude Code's own state files (`installed_plugins.json`), whose shape is
// not. What each plugin contains is read from its install directory, following the
// documented standard layout and the manifest's component path fields. Only names
// leave this module: MCP server definitions (which can hold secrets) are reduced to
// their names before anything reaches the renderer.
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pluginActionScope, type PluginScope } from "./claude-plugin-actions";

/** Runs `claude <args>` and resolves with stdout; rejects on a non-zero exit. */
export type ClaudeOutputRunner = (args: string[]) => Promise<string>;

export type PluginOrigin = "marketplace" | "inline" | "skills-dir" | "synced" | "builtin" | "other";

export interface PluginComponents {
  skills: string[];
  agents: string[];
  commands: string[];
  /** Hook event names, each once. */
  hooks: string[];
  mcpServers: string[];
  lspServers: string[];
  outputStyles: string[];
  /** The install directory could not be read, so the lists are empty. */
  unreadable?: boolean;
  /** A list hit the scan limit. */
  truncated?: boolean;
}

export interface PluginInfo {
  /** `name@origin`, as Claude Code shows it. */
  id: string;
  name: string;
  /** The part after `@` (a marketplace name, `inline`, `skills-dir`, `synced`). */
  marketplace: string;
  origin: PluginOrigin;
  version: string;
  /** user, project, local, managed, session or synced. */
  scope: string;
  enabled: boolean;
  projectPath?: string;
  displayName?: string;
  description?: string;
  requiredByOrganization?: boolean;
  /** Load errors and notes Claude Code reported, as written. */
  errors: string[];
  notes: string[];
  components: PluginComponents;
  /** The scope at which Kitroom can change it from the current place (#6), if any. */
  changeScope?: PluginScope;
}

export interface MarketplaceInfo {
  name: string;
  /** github, git, url, directory, file or claudeai. */
  source: string;
  /** `owner/repo`, the clone URL or the local path, whichever applies. */
  location?: string;
  ref?: string;
}

export interface PluginReport {
  /** A project is open, so project and local installs are possible. */
  hasProject?: boolean;
  plugins: PluginInfo[];
  marketplaces: MarketplaceInfo[];
  /** Why the marketplace list is missing, if it could not be read. */
  marketplaceError?: string;
}

const MAX_ITEMS = 200;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_TEXT = 300;

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function short(v: string): string {
  // Control characters stripped: these strings are shown as plain text.
  // eslint-disable-next-line no-control-regex
  const clean = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT)}…` : clean;
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50).map(short) : [];
}

/** The JSON value at the start of CLI output, ignoring anything printed before it. */
function parseJsonOutput(stdout: string): unknown {
  const start = stdout.search(/[[{]/);
  if (start < 0) throw new Error("no JSON in the output");
  return JSON.parse(stdout.slice(start));
}

function originOf(marketplace: string): PluginOrigin {
  if (marketplace === "inline" || marketplace === "skills-dir" || marketplace === "synced" || marketplace === "builtin") return marketplace;
  return marketplace ? "marketplace" : "other";
}

export interface ListedPlugin {
  id: string;
  version: string;
  scope: string;
  enabled: boolean;
  installPath?: string;
  readFromFolder?: string;
  projectPath?: string;
  requiredByOrganization?: boolean;
  mcpServerNames: string[];
  errors: string[];
  notes: string[];
}

/** `claude plugin list --json` (an array, or `{installed}` with `--available`). */
export function parsePluginList(stdout: string): ListedPlugin[] {
  const raw = parseJsonOutput(stdout);
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { installed?: unknown }).installed) ? (raw as { installed: unknown[] }).installed : null;
  if (!list) throw new Error("unexpected plugin list");
  const out: ListedPlugin[] = [];
  for (const entry of list.slice(0, MAX_ITEMS)) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const id = str(e.id);
    if (!id) continue;
    const mcp = e.mcpServers && typeof e.mcpServers === "object" && !Array.isArray(e.mcpServers) ? Object.keys(e.mcpServers) : [];
    out.push({
      id: short(id),
      version: short(str(e.version) ?? "unknown"),
      scope: short(str(e.scope) ?? ""),
      enabled: e.enabled === true,
      installPath: str(e.installPath),
      readFromFolder: str(e.readFromFolder),
      projectPath: str(e.projectPath),
      requiredByOrganization: e.requiredByOrganization === true || undefined,
      mcpServerNames: mcp.slice(0, MAX_ITEMS).map(short),
      errors: stringList(e.errors),
      notes: stringList(e.notes),
    });
  }
  return out;
}

/** `claude plugin marketplace list --json`. */
export function parseMarketplaceList(stdout: string): MarketplaceInfo[] {
  const raw = parseJsonOutput(stdout);
  if (!Array.isArray(raw)) throw new Error("unexpected marketplace list");
  const out: MarketplaceInfo[] = [];
  for (const entry of raw.slice(0, MAX_ITEMS)) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const name = str(e.name);
    if (!name) continue;
    const source = str(e.source) ?? "";
    const location = str(e.repo) ?? str(e.url) ?? str(e.path);
    out.push({
      name: short(name),
      source: short(source),
      location: location ? short(withoutCredentials(location)) : undefined,
      ref: str(e.ref) ? short(str(e.ref)!) : undefined,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** A clone URL with a user name or password in it is shown without them. */
function withoutCredentials(location: string): string {
  try {
    const u = new URL(location);
    if (u.username || u.password) {
      u.username = "";
      u.password = "";
      return u.toString();
    }
  } catch {
    // Not a URL (owner/repo or a path).
  }
  return location;
}

// ---- components -------------------------------------------------------------

async function isDir(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() ?? false;
}

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() ?? false;
}

async function readJson(path: string): Promise<unknown> {
  const s = await stat(path).catch(() => null);
  if (!s?.isFile() || s.size > MAX_JSON_BYTES) return undefined;
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * A manifest path (`./x`) inside the plugin root, or null. Claude Code itself
 * rejects paths that leave the plugin, so they are not followed here either.
 */
async function inside(root: string, rel: unknown): Promise<string | null> {
  if (typeof rel !== "string") return null;
  if (rel !== "." && !rel.startsWith("./")) return null;
  if (rel.includes("\\") || rel.split("/").includes("..")) return null;
  const target = resolve(root, rel);
  const real = await realpath(target).catch(() => null);
  if (!real) return null;
  const rootReal = await realpath(root).catch(() => root);
  const r = relative(rootReal, real);
  if (r !== "" && (r.startsWith("..") || isAbsolute(r) || r.split(sep)[0] === "..")) return null;
  return real;
}

function paths(v: unknown): unknown[] {
  return Array.isArray(v) ? v : v === undefined ? [] : [v];
}

class Names {
  private set = new Set<string>();
  truncated = false;
  add(name: string): void {
    if (this.set.size >= MAX_ITEMS) {
      this.truncated = true;
      return;
    }
    this.set.add(short(name));
  }
  list(): string[] {
    return [...this.set].sort((a, b) => a.localeCompare(b));
  }
}

async function entries(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [] as string[])).filter((n) => !n.startsWith(".")).slice(0, MAX_ITEMS * 2);
}

async function skillsIn(dir: string, out: Names): Promise<void> {
  if (await isFile(join(dir, "SKILL.md"))) {
    out.add(dir.split(sep).pop() ?? dir);
    return;
  }
  for (const name of await entries(dir)) {
    if (await isFile(join(dir, name, "SKILL.md"))) out.add(name);
  }
}

/** Markdown files below `dir`, named by their path without `.md` (subfolders join with `:`). */
async function markdownIn(dir: string, out: Names, prefix = "", depth = 0): Promise<void> {
  for (const name of await entries(dir)) {
    const path = join(dir, name);
    const info = await lstat(path).catch(() => null);
    if (!info || info.isSymbolicLink()) continue;
    if (info.isDirectory() && depth < 3) await markdownIn(path, out, `${prefix}${name}:`, depth + 1);
    else if (info.isFile() && name.toLowerCase().endsWith(".md")) out.add(prefix + name.slice(0, -3));
  }
}

function keysOf(v: unknown, out: Names): void {
  if (v && typeof v === "object" && !Array.isArray(v)) for (const k of Object.keys(v)) out.add(k);
}

/** Event names of a hooks file (`{hooks: {...}}`) or an inline event map. */
function hookEvents(v: unknown, wrapped: boolean, out: Names): void {
  if (!v || typeof v !== "object" || Array.isArray(v)) return;
  const map = wrapped ? (v as { hooks?: unknown }).hooks : v;
  keysOf(map, out);
}

/** Server names of an `.mcp.json`-style file (`{mcpServers: {...}}`) or a bare map. */
function serverNames(v: unknown, out: Names): void {
  if (!v || typeof v !== "object" || Array.isArray(v)) return;
  const inner = (v as { mcpServers?: unknown }).mcpServers;
  keysOf(inner && typeof inner === "object" ? inner : v, out);
}

/** What a plugin directory contains, by name only. */
export async function pluginComponents(root: string): Promise<{ components: PluginComponents; name?: string; displayName?: string; description?: string }> {
  const empty: PluginComponents = { skills: [], agents: [], commands: [], hooks: [], mcpServers: [], lspServers: [], outputStyles: [] };
  if (!(await isDir(root))) return { components: { ...empty, unreadable: true } };
  const manifestRaw = await readJson(join(root, ".claude-plugin", "plugin.json"));
  const manifest = manifestRaw && typeof manifestRaw === "object" && !Array.isArray(manifestRaw) ? (manifestRaw as Record<string, unknown>) : {};

  const skills = new Names();
  if (await isDir(join(root, "skills"))) await skillsIn(join(root, "skills"), skills);
  else if (manifest.skills === undefined && (await isFile(join(root, "SKILL.md")))) skills.add(str(manifest.name) ?? root.split(sep).pop() ?? "skill");
  for (const p of paths(manifest.skills)) {
    const dir = await inside(root, p);
    if (dir && (await isDir(dir))) await skillsIn(dir, skills);
  }

  const agents = new Names();
  if (manifest.agents === undefined) await markdownIn(join(root, "agents"), agents);
  for (const p of paths(manifest.agents)) {
    const file = await inside(root, p);
    if (file && file.toLowerCase().endsWith(".md") && (await isFile(file))) agents.add(file.split(sep).pop()!.slice(0, -3));
  }

  const commands = new Names();
  const cmd = manifest.commands;
  if (cmd === undefined) await markdownIn(join(root, "commands"), commands);
  else if (cmd && typeof cmd === "object" && !Array.isArray(cmd)) keysOf(cmd, commands);
  else
    for (const p of paths(cmd)) {
      const target = await inside(root, p);
      if (!target) continue;
      if (await isDir(target)) await markdownIn(target, commands);
      else if (target.toLowerCase().endsWith(".md")) commands.add(target.split(sep).pop()!.slice(0, -3));
    }

  const hooks = new Names();
  hookEvents(await readJson(join(root, "hooks", "hooks.json")), true, hooks);
  for (const p of paths(manifest.hooks)) {
    if (typeof p === "string") {
      const file = await inside(root, p);
      if (file) hookEvents(await readJson(file), true, hooks);
    } else hookEvents(p, false, hooks);
  }

  const mcp = new Names();
  serverNames(await readJson(join(root, ".mcp.json")), mcp);
  for (const p of paths(manifest.mcpServers)) {
    if (typeof p === "string") {
      if (/\.(mcpb|dxt)$/i.test(p)) {
        mcp.add(p.split("/").pop()!);
        continue;
      }
      const file = await inside(root, p);
      if (file) serverNames(await readJson(file), mcp);
    } else keysOf(p, mcp);
  }

  const lsp = new Names();
  keysOf(await readJson(join(root, ".lsp.json")), lsp);
  for (const p of paths(manifest.lspServers)) {
    if (typeof p === "string") {
      const file = await inside(root, p);
      if (file) keysOf(await readJson(file), lsp);
    } else keysOf(p, lsp);
  }

  const styles = new Names();
  if (manifest.outputStyles === undefined) await markdownIn(join(root, "output-styles"), styles);
  for (const p of paths(manifest.outputStyles)) {
    const target = await inside(root, p);
    if (!target) continue;
    if (await isDir(target)) await markdownIn(target, styles);
    else if (target.toLowerCase().endsWith(".md")) styles.add(target.split(sep).pop()!.slice(0, -3));
  }

  const all = [skills, agents, commands, hooks, mcp, lsp, styles];
  return {
    name: str(manifest.name) ? short(str(manifest.name)!) : undefined,
    displayName: str(manifest.displayName) ? short(str(manifest.displayName)!) : undefined,
    description: str(manifest.description) ? short(str(manifest.description)!) : undefined,
    components: {
      skills: skills.list(),
      agents: agents.list(),
      commands: commands.list(),
      hooks: hooks.list(),
      mcpServers: mcp.list(),
      lspServers: lsp.list(),
      outputStyles: styles.list(),
      truncated: all.some((n) => n.truncated) || undefined,
    },
  };
}

/** Installed plugins with their contents, and the marketplaces Claude Code knows. */
export async function readPlugins(run: ClaudeOutputRunner, project = ""): Promise<PluginReport> {
  const listed = parsePluginList(await run(["plugin", "list", "--json"]));
  let marketplaces: MarketplaceInfo[] = [];
  let marketplaceError: string | undefined;
  try {
    marketplaces = parseMarketplaceList(await run(["plugin", "marketplace", "list", "--json"]));
  } catch (e) {
    marketplaceError = short((e as Error).message);
  }
  const plugins: PluginInfo[] = [];
  for (const p of listed) {
    const at = p.id.lastIndexOf("@");
    const name = at > 0 ? p.id.slice(0, at) : p.id;
    const marketplace = at > 0 ? p.id.slice(at + 1) : "";
    const dir = p.readFromFolder ?? p.installPath;
    const scanned = dir ? await pluginComponents(dir) : { components: { skills: [], agents: [], commands: [], hooks: [], mcpServers: [], lspServers: [], outputStyles: [], unreadable: true } as PluginComponents };
    // The CLI knows MCP servers declared in the marketplace entry too.
    const mcp = [...new Set([...scanned.components.mcpServers, ...p.mcpServerNames])].sort((a, b) => a.localeCompare(b));
    plugins.push({
      id: p.id,
      name,
      marketplace,
      origin: originOf(marketplace),
      version: p.version,
      scope: p.scope,
      enabled: p.enabled,
      projectPath: p.projectPath,
      displayName: "displayName" in scanned ? scanned.displayName : undefined,
      description: "description" in scanned ? scanned.description : undefined,
      requiredByOrganization: p.requiredByOrganization,
      errors: p.errors,
      notes: p.notes,
      components: { ...scanned.components, mcpServers: mcp },
    });
  }
  for (const p of plugins) p.changeScope = pluginActionScope(p, project) ?? undefined;
  plugins.sort((a, b) => a.name.localeCompare(b.name) || a.marketplace.localeCompare(b.marketplace) || a.scope.localeCompare(b.scope));
  return { hasProject: !!project, plugins, marketplaces, marketplaceError };
}

export interface AvailablePlugin {
  /** `name@marketplace`. */
  id: string;
  description?: string;
  version?: string;
  installCount?: number;
}

/** `claude plugin list --available --json`: plugins the added marketplaces offer. */
export function parseAvailablePlugins(stdout: string): AvailablePlugin[] {
  const raw = parseJsonOutput(stdout);
  const list = raw && typeof raw === "object" && Array.isArray((raw as { available?: unknown }).available) ? (raw as { available: unknown[] }).available : [];
  const out: AvailablePlugin[] = [];
  for (const entry of list.slice(0, 1000)) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const id = str(e.pluginId) ?? (str(e.name) && str(e.marketplaceName) ? `${str(e.name)}@${str(e.marketplaceName)}` : undefined);
    if (!id) continue;
    out.push({
      id: short(id),
      description: str(e.description) ? short(str(e.description)!) : undefined,
      version: str(e.version) ? short(str(e.version)!) : undefined,
      installCount: typeof e.installCount === "number" && Number.isFinite(e.installCount) ? e.installCount : undefined,
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export async function readAvailablePlugins(run: ClaudeOutputRunner): Promise<AvailablePlugin[]> {
  return parseAvailablePlugins(await run(["plugin", "list", "--available", "--json"]));
}

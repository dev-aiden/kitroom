// Installing, removing and turning Claude Code plugins on or off (#6), only through
// the official CLI (`claude plugin install|uninstall|enable|disable`), never by
// editing `enabledPlugins` or Claude Code's plugin records directly.
//
// Before each command the settings file it writes is copied to
// ~/.kitroom/backups/plugins/ (0600), and the action is logged so it can be undone
// by the opposite command. Undo does not copy the backup back: other settings in the
// same file may have changed since, and the backup stays for recovery by hand.
//
// Kitroom never accepts an install command a marketplace asks to run (`-y` /
// `--accept-command`): without a terminal Claude Code then refuses the install,
// and the user can run it in a terminal where they see the command.
//
// Marketplaces (#7) are added, refreshed and removed the same way
// (`claude plugin marketplace add|update|remove`). Removing one from its last
// scope also uninstalls its plugins and deletes their options and data, so it has
// no undo; undoing an add removes the marketplace again only while none of its
// plugins is installed.
import { chmod, copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { claudePaths } from "./claude/paths";
import { parseMarketplaceList, parsePluginList, readPlugins, type ClaudeOutputRunner, type PluginInfo, type PluginReport } from "./claude-plugins";
import type { PathContext } from "./types";
import { forgeHome } from "./write/store";

export type PluginActionKind = "install" | "uninstall" | "enable" | "disable";
export type PluginScope = "user" | "project" | "local";

export interface PluginAction {
  kind: PluginActionKind;
  /** `name@marketplace` (or `name@synced` for enable/disable). */
  id: string;
  scope: PluginScope;
}

export type MarketplaceActionKind = "add" | "remove" | "update";

export interface MarketplaceAction {
  target: "marketplace";
  kind: MarketplaceActionKind;
  /** For add: what `claude plugin marketplace add` takes (owner/repo, a URL, a path). */
  source?: string;
  /** For remove and update: the marketplace name the list shows. */
  name?: string;
  /** For add: the settings file to declare it in. Remove always covers every scope. */
  scope?: PluginScope;
}

export type AnyPluginAction = PluginAction | MarketplaceAction;

export function isMarketplaceAction(a: AnyPluginAction): a is MarketplaceAction {
  return (a as MarketplaceAction).target === "marketplace";
}

export interface PluginActionResult {
  ok: boolean;
  /** Claude Code's own message, as written (control characters removed). */
  message: string;
  failureCode?: string;
  /** Nothing changed because the plugin was already in that state. */
  already?: boolean;
}

export interface PluginLogEntry {
  at: string;
  action: AnyPluginAction;
  /** The command changed something (a no-op or a failure is logged with false). */
  ok: boolean;
  message: string;
  /** Settings files copied before the command. */
  backups?: string[];
  /** For a marketplace add: the name it got, when it was new. */
  added?: string;
  /** Has no undo (marketplace remove and update). */
  noUndo?: boolean;
  /** This entry was undone (by the entry with this time). */
  undoneAt?: string;
  /** This entry undid the one at that time. */
  undoes?: string;
}

const KINDS: readonly PluginActionKind[] = ["install", "uninstall", "enable", "disable"];
const SCOPES: readonly PluginScope[] = ["user", "project", "local"];
const PART = "[A-Za-z0-9][A-Za-z0-9._-]{0,127}";
const ID = new RegExp(`^${PART}@${PART}$`);
const MAX_LOG = 200;
const MARKETPLACE_KINDS: readonly MarketplaceActionKind[] = ["add", "remove", "update"];
const NAME = new RegExp(`^${PART}$`);
// Passed as one argument; on Windows the CLI shim runs through cmd.exe, so only
// characters that mean nothing there are allowed (no spaces, quotes, & | < > ^ % !).
const SOURCE = /^[A-Za-z0-9._~/\\:@#+=?-]{1,500}$/;

/** Throws unless the action is one Kitroom runs. */
export function checkPluginAction(a: unknown, hasProject: boolean): PluginAction {
  if (!a || typeof a !== "object") throw new Error("invalid plugin action");
  const { kind, id, scope } = a as Record<string, unknown>;
  if (typeof kind !== "string" || !KINDS.includes(kind as PluginActionKind)) throw new Error("unknown plugin action");
  if (typeof id !== "string" || !ID.test(id)) throw new Error("invalid plugin id");
  if (typeof scope !== "string" || !SCOPES.includes(scope as PluginScope)) throw new Error("unknown plugin scope");
  const origin = id.slice(id.lastIndexOf("@") + 1);
  if (origin === "inline" || origin === "skills-dir" || origin === "builtin") throw new Error("This plugin is not installed from a marketplace.");
  if (origin === "synced" && (kind === "install" || kind === "uninstall" || scope !== "user"))
    throw new Error("A plugin synced from claude.ai can only be turned on or off for your user.");
  if (scope !== "user" && !hasProject) throw new Error("Choose a project first.");
  return { kind: kind as PluginActionKind, id, scope: scope as PluginScope };
}

/** Throws unless the marketplace action is one Kitroom runs. */
export function checkMarketplaceAction(a: unknown, hasProject: boolean): MarketplaceAction {
  if (!a || typeof a !== "object") throw new Error("invalid marketplace action");
  const { kind, source, name, scope } = a as Record<string, unknown>;
  if (typeof kind !== "string" || !MARKETPLACE_KINDS.includes(kind as MarketplaceActionKind)) throw new Error("unknown marketplace action");
  if (kind === "add") {
    if (typeof source !== "string" || !SOURCE.test(source) || source.startsWith("-"))
      throw new Error("Use owner/repo, a URL or a folder path without spaces. For anything else, add it in a terminal.");
    if (typeof scope !== "string" || !SCOPES.includes(scope as PluginScope)) throw new Error("unknown plugin scope");
    if (scope !== "user" && !hasProject) throw new Error("Choose a project first.");
    return { target: "marketplace", kind, source, scope: scope as PluginScope };
  }
  if (typeof name !== "string" || !NAME.test(name)) throw new Error("invalid marketplace name");
  return { target: "marketplace", kind: kind as MarketplaceActionKind, name };
}

/** CLI arguments for a marketplace action. */
export function marketplaceActionArgs(a: MarketplaceAction): string[] {
  if (a.kind === "add") return ["plugin", "marketplace", "add", a.source!, "--scope", a.scope!, "--json"];
  return ["plugin", "marketplace", a.kind, a.name!, "--json"];
}

/** CLI arguments for an action. */
export function pluginActionArgs(a: PluginAction): string[] {
  const args = ["plugin", a.kind, a.id, "--scope", a.scope, "--json"];
  // Keep the plugin's data folder so that undoing an uninstall gets it back.
  if (a.kind === "uninstall") args.splice(3, 0, "--keep-data");
  return args;
}

/** The action that undoes `a`. */
export function reversePluginAction(a: PluginAction): PluginAction {
  const kind: Record<PluginActionKind, PluginActionKind> = { install: "uninstall", uninstall: "install", enable: "disable", disable: "enable" };
  return { ...a, kind: kind[a.kind] };
}

/** The settings file the command writes for a scope. */
export function pluginSettingsFile(ctx: PathContext, scope: PluginScope): string {
  const p = claudePaths(ctx);
  if (scope === "user") return p.global.settings;
  return scope === "project" ? p.project.settings : p.project.localSettings;
}

function clean(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, 500);
}

/** The JSON object on the last line of `--json` output. */
export function parseActionResult(stdout: string): PluginActionResult {
  const line = stdout.trim().split(/\r?\n/).pop() ?? "";
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return { ok: false, message: clean(stdout) || "no result" };
  }
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const message = typeof r.message === "string" ? clean(r.message) : "";
  const failureCode = typeof r.failureCode === "string" ? clean(r.failureCode) : undefined;
  const already = r.alreadyInGoalState === true || failureCode === "already_in_goal_state" || undefined;
  return { ok: r.outcome === "ok" || already === true, message, failureCode, already };
}

function logPath(ctx: PathContext): string {
  return join(forgeHome(ctx), "plugin-log.json");
}

export async function readPluginLog(ctx: PathContext): Promise<PluginLogEntry[]> {
  try {
    const raw = JSON.parse(await readFile(logPath(ctx), "utf8"));
    return Array.isArray(raw) ? (raw as PluginLogEntry[]) : [];
  } catch {
    return [];
  }
}

async function writeLog(ctx: PathContext, log: PluginLogEntry[]): Promise<void> {
  const path = logPath(ctx);
  await mkdir(forgeHome(ctx), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(log.slice(-MAX_LOG), null, 2) + "\n", { mode: 0o600 });
  await rename(tmp, path);
}

function backupName(at: string, scope: PluginScope): string {
  return `${at.replace(/[:.]/g, "-")}-${scope}.json`;
}

async function backup(ctx: PathContext, scopes: PluginScope[], at: string): Promise<string[]> {
  const out: string[] = [];
  for (const scope of scopes) {
    const file = pluginSettingsFile(ctx, scope);
    if (!(await stat(file).catch(() => null))?.isFile()) continue;
    const dir = join(forgeHome(ctx), "backups", "plugins");
    await mkdir(dir, { recursive: true });
    const target = join(dir, backupName(at, scope));
    await copyFile(file, target);
    await chmod(target, 0o600).catch(() => undefined);
    out.push(target);
  }
  return out;
}

let queue: Promise<unknown> = Promise.resolve();

/** One command at a time, so that two clicks never interleave their log writes. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn);
  queue = next.catch(() => undefined);
  return next;
}

/** A log time no earlier entry has (entries are found by it). */
function freshTime(log: PluginLogEntry[]): string {
  let t = Date.now();
  while (log.some((e) => e.at === new Date(t).toISOString())) t++;
  return new Date(t).toISOString();
}

async function runArgs(run: ClaudeOutputRunner, args: string[]): Promise<PluginActionResult> {
  try {
    return parseActionResult(await run(args));
  } catch (e) {
    // A non-zero exit still prints the JSON result line.
    const out = (e as { stdout?: string }).stdout;
    const result = out ? parseActionResult(out) : { ok: false, message: clean((e as Error).message) };
    result.ok = result.ok && result.already === true;
    return result;
  }
}

async function marketplaceNames(run: ClaudeOutputRunner): Promise<Set<string> | null> {
  try {
    return new Set(parseMarketplaceList(await run(["plugin", "marketplace", "list", "--json"])).map((m) => m.name));
  } catch {
    return null;
  }
}

async function runOne(ctx: PathContext, action: AnyPluginAction, run: ClaudeOutputRunner, undoes?: string): Promise<PluginActionResult> {
  const at = freshTime(await readPluginLog(ctx));
  const market = isMarketplaceAction(action);
  // Remove covers every scope, so every settings file it may write is backed up.
  const scopes: PluginScope[] = market
    ? action.kind === "add"
      ? [action.scope!]
      : action.kind === "remove"
        ? ctx.project
          ? ["user", "project", "local"]
          : ["user"]
        : []
    : [action.scope];
  const backups = await backup(ctx, scopes, at);
  const before = market && action.kind === "add" ? await marketplaceNames(run) : null;
  const result = await runArgs(run, market ? marketplaceActionArgs(action) : pluginActionArgs(action));
  let added: string | undefined;
  if (before && result.ok && !result.already) {
    const after = await marketplaceNames(run);
    const fresh = after ? [...after].filter((n) => !before.has(n)) : [];
    if (fresh.length === 1) added = fresh[0];
  }
  const log = await readPluginLog(ctx);
  log.push({
    at,
    action,
    // "Already in that state" changed nothing.
    ok: result.ok && !result.already,
    message: result.message,
    backups: backups.length ? backups : undefined,
    added,
    noUndo: market && (action.kind !== "add" || !added) ? true : undefined,
    undoes,
  });
  if (undoes && result.ok) {
    const target = log.find((e) => e.at === undoes);
    if (target) target.undoneAt = at;
  }
  await writeLog(ctx, log);
  return result;
}

/**
 * Runs one action through the CLI, after backing up the settings files it writes,
 * and logs it. A failure from Claude Code is returned, not thrown.
 */
export function runPluginAction(ctx: PathContext, action: AnyPluginAction, run: ClaudeOutputRunner, undoes?: string): Promise<PluginActionResult> {
  return serial(() => runOne(ctx, action, run, undoes));
}

/** Whether a logged change can be undone (ignoring what is installed now). */
export function canUndo(e: PluginLogEntry): boolean {
  return e.ok && !e.undoneAt && !e.undoes && !e.noUndo;
}

/**
 * Undoes a logged action by running the opposite command. A marketplace add is
 * undone only while none of its plugins is installed, since removing it would
 * uninstall them.
 */
export async function undoPluginAction(ctx: PathContext, at: string, run: ClaudeOutputRunner): Promise<PluginActionResult> {
  await queue;
  const entry = (await readPluginLog(ctx)).find((e) => e.at === at);
  if (!entry || !canUndo(entry)) throw new Error("This plugin change can't be undone.");
  const a = entry.action;
  if (isMarketplaceAction(a)) {
    const name = entry.added!;
    const installed = parsePluginList(await run(["plugin", "list", "--json"])).filter((p) => p.id.endsWith(`@${name}`));
    if (installed.length > 0) throw new Error(`Plugins from ${name} are installed. Remove them first, or remove the marketplace yourself.`);
    // Only the declaration this add made.
    const result = await serial(async () => {
      const t = freshTime(await readPluginLog(ctx));
      const backups = await backup(ctx, [a.scope!], t);
      const r = await runArgs(run, ["plugin", "marketplace", "remove", name, "--scope", a.scope!, "--json"]);
      const log = await readPluginLog(ctx);
      log.push({ at: t, action: { target: "marketplace", kind: "remove", name }, ok: r.ok && !r.already, message: r.message, backups: backups.length ? backups : undefined, noUndo: true, undoes: entry.at });
      if (r.ok) {
        const target = log.find((e) => e.at === entry.at);
        if (target) target.undoneAt = t;
      }
      await writeLog(ctx, log);
      return r;
    });
    return result;
  }
  return runPluginAction(ctx, reversePluginAction(a), run, entry.at);
}

export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
  return norm(a) === norm(b);
}

/**
 * The scope at which Kitroom may change an installed plugin from the current place
 * (`project` is the open project, or ""), or null: plugins an organization requires,
 * managed or session plugins, ones not from a marketplace, and project plugins of
 * another project are left alone.
 */
export function pluginActionScope(p: PluginInfo, project: string): PluginScope | null {
  if (p.requiredByOrganization) return null;
  if (p.origin === "synced") return "user";
  if (p.origin !== "marketplace") return null;
  if (p.scope === "user") return "user";
  if ((p.scope === "project" || p.scope === "local") && project && p.projectPath && samePath(p.projectPath, project)) return p.scope;
  return null;
}

/** The installed plugins, each with the scope at which Kitroom can change it here. */
export async function readPluginsHere(run: ClaudeOutputRunner, project: string): Promise<PluginReport> {
  const report = await readPlugins(run);
  for (const p of report.plugins) p.changeScope = pluginActionScope(p, project) ?? undefined;
  return { ...report, hasProject: !!project };
}

/**
 * Checks an action on an installed plugin against a fresh list: the plugin must be
 * installed at that scope here, and Kitroom must be allowed to change it. Installing
 * needs a marketplace plugin that is not installed at that scope yet. A marketplace
 * must be in the list to be removed or refreshed, and not one hosted on claude.ai.
 */
export function checkAgainstReport(a: AnyPluginAction, report: PluginReport, project: string): void {
  if (isMarketplaceAction(a)) {
    if (a.kind === "add") return;
    const m = report.marketplaces.find((x) => x.name === a.name);
    if (!m) throw new Error("This marketplace isn't in the list.");
    if (m.source === "claudeai") throw new Error("A marketplace hosted on claude.ai is changed on claude.ai.");
    return;
  }
  const here = report.plugins.filter((p) => p.id === a.id && pluginActionScope(p, project) === a.scope);
  if (a.kind === "install") {
    if (here.length > 0) throw new Error("This plugin is already installed there.");
    return;
  }
  if (here.length === 0) throw new Error("This plugin can't be changed from here.");
  if (a.kind !== "enable" && a.kind !== "disable" && here[0].origin === "synced") throw new Error("A plugin synced from claude.ai can only be turned on or off.");
}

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
import { chmod, copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { claudePaths } from "./claude/paths";
import type { ClaudeOutputRunner, PluginInfo, PluginReport } from "./claude-plugins";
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
  action: PluginAction;
  ok: boolean;
  message: string;
  /** The settings file copied before the command, if it existed. */
  backup?: string;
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

async function backup(ctx: PathContext, scope: PluginScope, file: string, at: string): Promise<string | undefined> {
  if (!(await stat(file).catch(() => null))?.isFile()) return undefined;
  const dir = join(forgeHome(ctx), "backups", "plugins");
  await mkdir(dir, { recursive: true });
  const target = join(dir, `${at.replace(/[:.]/g, "-")}-${scope}.json`);
  await copyFile(file, target);
  await chmod(target, 0o600).catch(() => undefined);
  return target;
}

/**
 * Runs one action through the CLI, after backing up the settings file it writes,
 * and logs it. A failure from Claude Code is returned, not thrown.
 */
export function runPluginAction(ctx: PathContext, action: PluginAction, run: ClaudeOutputRunner, undoes?: string): Promise<PluginActionResult> {
  // One command at a time, so that two clicks never interleave their log writes.
  const next = queue.then(() => runOne(ctx, action, run, undoes));
  queue = next.catch(() => undefined);
  return next;
}

let queue: Promise<unknown> = Promise.resolve();

/** A log time no earlier entry has (entries are found by it). */
function freshTime(log: PluginLogEntry[]): string {
  let t = Date.now();
  while (log.some((e) => e.at === new Date(t).toISOString())) t++;
  return new Date(t).toISOString();
}

async function runOne(ctx: PathContext, action: PluginAction, run: ClaudeOutputRunner, undoes?: string): Promise<PluginActionResult> {
  const at = freshTime(await readPluginLog(ctx));
  const saved = await backup(ctx, action.scope, pluginSettingsFile(ctx, action.scope), at);
  let result: PluginActionResult;
  try {
    result = parseActionResult(await run(pluginActionArgs(action)));
  } catch (e) {
    // A non-zero exit still prints the JSON result line.
    const out = (e as { stdout?: string }).stdout;
    result = out ? parseActionResult(out) : { ok: false, message: clean((e as Error).message) };
    result.ok = result.ok && result.already === true;
  }
  const log = await readPluginLog(ctx);
  // Only a change is logged as undoable; "already in that state" changed nothing.
  log.push({ at, action, ok: result.ok && !result.already, message: result.message, backup: saved, undoes });
  if (undoes && result.ok) {
    const target = log.find((e) => e.at === undoes);
    if (target) target.undoneAt = at;
  }
  await writeLog(ctx, log);
  return result;
}

/** Undoes a logged action by running the opposite command. */
export async function undoPluginAction(ctx: PathContext, at: string, run: ClaudeOutputRunner): Promise<PluginActionResult> {
  await queue;
  const entry = (await readPluginLog(ctx)).find((e) => e.at === at);
  if (!entry || !entry.ok || entry.undoneAt || entry.undoes) throw new Error("This plugin change can't be undone.");
  return runPluginAction(ctx, reversePluginAction(entry.action), run, entry.at);
}

function samePath(a: string, b: string): boolean {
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

/**
 * Checks an action on an installed plugin against a fresh list: the plugin must be
 * installed at that scope here, and Kitroom must be allowed to change it. Installing
 * needs a marketplace plugin that is not installed at that scope yet.
 */
export function checkAgainstReport(a: PluginAction, report: PluginReport, project: string): void {
  const here = report.plugins.filter((p) => p.id === a.id && pluginActionScope(p, project) === a.scope);
  if (a.kind === "install") {
    if (here.length > 0) throw new Error("This plugin is already installed there.");
    return;
  }
  if (here.length === 0) throw new Error("This plugin can't be changed from here.");
  if (a.kind !== "enable" && a.kind !== "disable" && here[0].origin === "synced") throw new Error("A plugin synced from claude.ai can only be turned on or off.");
}

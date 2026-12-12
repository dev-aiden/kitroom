// Changing Claude Code plugins and marketplaces through the official CLI (#6, #7).
//
// Kitroom never writes plugin state itself. Each change is one `claude plugin …`
// command that the user sees before it runs:
//
//   plan  → the exact arguments, the folder it runs in, the files it may change,
//           and how undo works (the opposite command, or none)
//   run   → back up those files to ~/.kitroom/backups/plugins/<id>/, run the
//           command (no shell on macOS / Linux, nothing on stdin), keep a record
//   undo  → run the opposite command (install ↔ uninstall, enable ↔ disable,
//           add ↔ remove). Updates cannot be undone (the CLI has no downgrade).
//
// The commands never get -y / --accept-command: when a marketplace declares a
// command to run for an install, the CLI refuses without a person confirming it,
// and Kitroom tells the user to install that one from Claude Code instead.
// uninstall always keeps the plugin's data folder (--keep-data), so installing it
// again (undo) gets the same data back.
// Checked against Claude Code 2.1.346 (`claude plugin … --help`, and a run in a
// fake HOME with a local marketplace).
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PluginOp, PluginOpPlan, PluginOpRecord, PluginScope } from "@kitroom/model";
import { commandText, opArgs, PLUGIN_SCOPES } from "@kitroom/model";
import type { PathContext } from "../types";
import { forgeHome, writeFileAtomic } from "../write/store";
import { claudePaths } from "./paths";
import { marketplaceSource } from "./plugins";

/** Runs `claude <args>` in `cwd`; resolves with the exit code and output (never rejects on a non-zero exit). */
export type PluginCliRunner = (args: string[], cwd: string) => Promise<{ code: number; stdout: string; stderr: string }>;

const PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}@[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const MARKETPLACE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/**
 * A marketplace source: owner/repo, an https / git URL or a path. No spaces or
 * shell characters (the Windows CLI shim runs through cmd.exe), no leading `-`
 * (it would read as an option), no credentials in a URL.
 */
const SOURCE = /^[A-Za-z0-9._~/\\:@+#=-]{1,500}$/;

function checkScope(ctx: PathContext, scope: unknown): PluginScope {
  if (!(PLUGIN_SCOPES as readonly unknown[]).includes(scope)) throw new Error(`Unknown scope: ${String(scope)}`);
  if (scope !== "user" && !ctx.project) throw new Error("Choose a project first.");
  return scope as PluginScope;
}

/** Validates an op that came from the renderer and returns a clean copy. */
export function cleanOp(ctx: PathContext, input: unknown): PluginOp {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  switch (o.kind) {
    case "install":
    case "uninstall":
    case "enable":
    case "disable":
    case "update": {
      const plugin = String(o.plugin ?? "").trim();
      if (!PLUGIN_ID.test(plugin)) throw new Error("Write the plugin as name@marketplace.");
      return { kind: o.kind, plugin, scope: checkScope(ctx, o.scope) };
    }
    case "marketplaceAdd": {
      const source = String(o.source ?? "").trim();
      if (!SOURCE.test(source) || source.startsWith("-")) {
        throw new Error("Write the marketplace as owner/repo, a URL or a folder path without spaces. For anything else, use /plugin in Claude Code.");
      }
      if (/^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*@/i.test(source)) throw new Error("Kitroom does not take a user name or token in the URL. Use your git credentials instead.");
      return { kind: "marketplaceAdd", source, scope: checkScope(ctx, o.scope) };
    }
    case "marketplaceRemove":
    case "marketplaceUpdate": {
      const name = String(o.name ?? "").trim();
      if (!MARKETPLACE.test(name)) throw new Error("Unknown marketplace name.");
      return { kind: o.kind, name };
    }
    default:
      throw new Error("Unknown plugin action.");
  }
}

export { commandText, opArgs };

function settingsFile(ctx: PathContext, scope: PluginScope): string {
  const p = claudePaths(ctx);
  return scope === "user" ? p.global.settings : scope === "project" ? p.project.settings : p.project.localSettings;
}

/** Files a command may change (the plugin cache itself is Claude Code's and not listed). */
function filesOf(ctx: PathContext, op: PluginOp): string[] {
  const g = claudePaths(ctx).global;
  const scopes: PluginScope[] = "scope" in op ? [op.scope] : ctx.project ? ["user", "project", "local"] : ["user"];
  const files = scopes.map((s) => settingsFile(ctx, s));
  if (op.kind !== "enable" && op.kind !== "disable") files.push(g.installedPlugins, g.knownMarketplaces);
  return [...new Set(files)];
}

const usesProject = (op: PluginOp) => "scope" in op && op.scope !== "user";

/** The plan shown before the command runs. Nothing is run or written. */
export async function planPluginOp(ctx: PathContext, input: unknown): Promise<PluginOpPlan> {
  const op = cleanOp(ctx, input);
  let reverse: PluginOp | null = null;
  const notes: string[] = [];
  switch (op.kind) {
    case "install":
      reverse = { ...op, kind: "uninstall" };
      break;
    case "uninstall":
      reverse = { ...op, kind: "install" };
      notes.push("keep-data");
      break;
    case "enable":
      reverse = { ...op, kind: "disable" };
      break;
    case "disable":
      reverse = { ...op, kind: "enable" };
      break;
    case "update":
    case "marketplaceUpdate":
      notes.push("no-undo-update");
      break;
    case "marketplaceAdd":
      // The marketplace's name is known only after it is added: undo looks it up then.
      break;
    case "marketplaceRemove": {
      const source = await marketplaceSource(ctx, op.name);
      if (source && SOURCE.test(source) && !source.startsWith("-")) {
        reverse = { kind: "marketplaceAdd", source, scope: "user" };
        notes.push("readd-user");
      } else notes.push("no-undo-source");
      break;
    }
  }
  if ("scope" in op && op.scope === "project") notes.push("team");
  notes.push("restart");
  return {
    id: randomUUID(),
    op,
    command: commandText(op),
    cwd: usesProject(op) ? ctx.project : ctx.home,
    files: filesOf(ctx, op),
    reverse,
    notes,
  };
}

function historyPath(ctx: PathContext): string {
  return join(forgeHome(ctx), "plugins", "history.json");
}

export async function readPluginHistory(ctx: PathContext): Promise<PluginOpRecord[]> {
  try {
    const data = JSON.parse(await readFile(historyPath(ctx), "utf8")) as unknown;
    return Array.isArray(data) ? (data as PluginOpRecord[]) : [];
  } catch {
    return [];
  }
}

async function writeHistory(ctx: PathContext, list: PluginOpRecord[]): Promise<void> {
  await writeFileAtomic(historyPath(ctx), `${JSON.stringify(list.slice(0, 50), null, 2)}\n`, 0o600);
}

/** The JSON result line the CLI prints with --json (the last line that parses). */
function resultOf(stdout: string): { outcome?: string; message?: string; marketplace?: string; failureCode?: string } | null {
  const lines = stdout.trim().split(/\r?\n/).reverse();
  for (const line of lines) {
    try {
      const v = JSON.parse(line) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) return v as never;
    } catch {
      // not the JSON line
    }
  }
  return null;
}

async function backup(ctx: PathContext, id: string, files: string[]): Promise<void> {
  const dir = join(forgeHome(ctx), "backups", "plugins", id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const index: { path: string; copy: string | null }[] = [];
  for (const [i, path] of files.entries()) {
    const copy = `${i}.bak`;
    try {
      await copyFile(path, join(dir, copy));
      index.push({ path, copy });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      index.push({ path, copy: null });
    }
  }
  await writeFileAtomic(join(dir, "files.json"), `${JSON.stringify(index, null, 2)}\n`, 0o600);
}

/** Message the CLI gave, cut short; a hint when it needs a person to confirm a command. */
function failure(result: ReturnType<typeof resultOf>, stderr: string, code: number): Error {
  const message = (result?.message ?? stderr.trim()).slice(0, 500) || `exit ${code}`;
  const needsPerson = /confirm|--accept-command|-y\b|shownCommand/i.test(message) || result?.failureCode === "needs_confirmation";
  return new Error(needsPerson ? `${message}\n\nThis plugin runs a command to install. Install it from Claude Code with /plugin, where you can read that command first.` : message);
}

/**
 * Runs a planned op: backs up the files, runs the CLI, records it. Throws with
 * the CLI's message when it fails (the files may then be unchanged; the backup stays).
 */
export async function runPluginOp(ctx: PathContext, plan: PluginOpPlan, run: PluginCliRunner): Promise<PluginOpRecord> {
  await backup(ctx, plan.id, plan.files);
  const { code, stdout, stderr } = await run(opArgs(plan.op), plan.cwd);
  const result = resultOf(stdout);
  if (code !== 0 || (result?.outcome && result.outcome !== "ok")) throw failure(result, stderr, code);
  let reverse = plan.reverse;
  if (plan.op.kind === "marketplaceAdd" && result?.marketplace && MARKETPLACE.test(result.marketplace)) {
    reverse = { kind: "marketplaceRemove", name: result.marketplace };
  }
  const record: PluginOpRecord = {
    id: plan.id,
    at: new Date().toISOString(),
    op: plan.op,
    command: plan.command,
    reverse,
    ...(usesProject(plan.op) ? { project: ctx.project } : {}),
  };
  await writeHistory(ctx, [record, ...(await readPluginHistory(ctx))]);
  return record;
}

/** Undo plan for a recorded op: its reverse, for the same project. */
export async function planPluginUndo(ctx: PathContext, id: string): Promise<PluginOpPlan> {
  const record = (await readPluginHistory(ctx)).find((r) => r.id === id);
  if (!record) throw new Error("That change is not in the history.");
  if (record.undoneAt) throw new Error("That change was already undone.");
  if (!record.reverse) throw new Error("This change cannot be undone.");
  const pctx = { ...ctx, project: record.project ?? ctx.project };
  return planPluginOp(pctx, record.reverse);
}

/** Marks a recorded op undone after its reverse ran. */
export async function markPluginUndone(ctx: PathContext, id: string): Promise<void> {
  const list = await readPluginHistory(ctx);
  const record = list.find((r) => r.id === id);
  if (!record) return;
  record.undoneAt = new Date().toISOString();
  await writeHistory(ctx, list);
}

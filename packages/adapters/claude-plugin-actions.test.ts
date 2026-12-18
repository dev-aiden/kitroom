import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  checkPluginAction,
  parseActionResult,
  pluginActionArgs,
  pluginSettingsFile,
  readPluginLog,
  reversePluginAction,
  runPluginAction,
  undoPluginAction,
} from "./claude-plugin-actions";
import type { PathContext } from "./types";

let root: string;
let ctx: PathContext;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-plugin-actions-"));
  ctx = { home: join(root, "home"), project: join(root, "proj"), env: { KITROOM_HOME: join(root, "forge") } };
});
afterEach(() => rm(root, { recursive: true, force: true }));

const ok = (command: string) => JSON.stringify({ command, outcome: "ok", message: `done ${command}` });

test("only marketplace plugin ids and known kinds and scopes pass", () => {
  assert.deepEqual(checkPluginAction({ kind: "install", id: "fmt@team", scope: "user" }, false), { kind: "install", id: "fmt@team", scope: "user" });
  for (const id of ["fmt", "-x@team", "fmt@team --scope", "a@b@c", "fmt@inline", "fmt@skills-dir", "../x@y", "fmt@team;rm"])
    assert.throws(() => checkPluginAction({ kind: "install", id, scope: "user" }, true), id);
  assert.throws(() => checkPluginAction({ kind: "update", id: "fmt@team", scope: "user" }, true));
  assert.throws(() => checkPluginAction({ kind: "enable", id: "fmt@team", scope: "managed" }, true));
  // Project and local scopes need a project.
  assert.throws(() => checkPluginAction({ kind: "enable", id: "fmt@team", scope: "project" }, false));
  checkPluginAction({ kind: "enable", id: "fmt@team", scope: "local" }, true);
  // claude.ai synced plugins can only be turned on or off for the user.
  checkPluginAction({ kind: "disable", id: "notes@synced", scope: "user" }, false);
  assert.throws(() => checkPluginAction({ kind: "uninstall", id: "notes@synced", scope: "user" }, false));
  assert.throws(() => checkPluginAction({ kind: "enable", id: "notes@synced", scope: "project" }, true));
});

test("arguments never accept a marketplace's install command, and uninstall keeps data", () => {
  assert.deepEqual(pluginActionArgs({ kind: "install", id: "fmt@team", scope: "project" }), ["plugin", "install", "fmt@team", "--scope", "project", "--json"]);
  assert.deepEqual(pluginActionArgs({ kind: "uninstall", id: "fmt@team", scope: "user" }), ["plugin", "uninstall", "fmt@team", "--keep-data", "--scope", "user", "--json"]);
  for (const kind of ["install", "uninstall", "enable", "disable"] as const) {
    const args = pluginActionArgs({ kind, id: "fmt@team", scope: "user" });
    assert.ok(!args.includes("-y") && !args.includes("--yes") && !args.includes("--prune"));
  }
  assert.equal(reversePluginAction({ kind: "install", id: "a@b", scope: "local" }).kind, "uninstall");
  assert.equal(reversePluginAction({ kind: "disable", id: "a@b", scope: "local" }).kind, "enable");
});

test("result line: ok, failed, already in that state, non-JSON", () => {
  assert.deepEqual(parseActionResult(`Installing…\n${ok("install")}`), { ok: true, message: "done install", failureCode: undefined, already: undefined });
  const failed = parseActionResult(JSON.stringify({ outcome: "failed", message: "needs\u0007 a terminal", failureCode: "needs_confirmation" }));
  assert.equal(failed.ok, false);
  assert.equal(failed.message, "needs a terminal");
  assert.equal(failed.failureCode, "needs_confirmation");
  const already = parseActionResult(JSON.stringify({ outcome: "failed", message: "already enabled", failureCode: "already_in_goal_state" }));
  assert.equal(already.ok, true);
  assert.equal(already.already, true);
  assert.equal(parseActionResult("boom").ok, false);
});

test("settings file per scope", () => {
  assert.equal(pluginSettingsFile(ctx, "user"), join(ctx.home, ".claude", "settings.json"));
  assert.equal(pluginSettingsFile(ctx, "project"), join(ctx.project, ".claude", "settings.json"));
  assert.equal(pluginSettingsFile(ctx, "local"), join(ctx.project, ".claude", "settings.local.json"));
});

test("run backs up the settings file, logs, and undo runs the opposite command once", async () => {
  const settings = join(ctx.home, ".claude", "settings.json");
  await mkdir(join(ctx.home, ".claude"), { recursive: true });
  await writeFile(settings, '{"theme":"dark"}\n');
  const calls: string[][] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    return ok(args[1]);
  };
  const action = { kind: "install" as const, id: "fmt@team", scope: "user" as const };
  assert.equal((await runPluginAction(ctx, action, run)).ok, true);
  const [entry] = await readPluginLog(ctx);
  assert.equal(entry.ok, true);
  assert.ok(entry.backup);
  assert.equal(await readFile(entry.backup!, "utf8"), '{"theme":"dark"}\n');
  if (process.platform !== "win32") assert.equal((await stat(entry.backup!)).mode & 0o777, 0o600);

  assert.equal((await undoPluginAction(ctx, entry.at, run)).ok, true);
  assert.deepEqual(calls[1], ["plugin", "uninstall", "fmt@team", "--keep-data", "--scope", "user", "--json"]);
  const log = await readPluginLog(ctx);
  assert.equal(log.length, 2);
  assert.equal(log[0].undoneAt, log[1].at);
  assert.equal(log[1].undoes, log[0].at);
  // Neither the undone entry nor the undo itself can be undone again.
  await assert.rejects(undoPluginAction(ctx, log[0].at, run));
  await assert.rejects(undoPluginAction(ctx, log[1].at, run));
  // The settings file itself is never written by Kitroom.
  assert.equal(await readFile(settings, "utf8"), '{"theme":"dark"}\n');
});

test("no settings file means no backup; a failed or no-op command can't be undone", async () => {
  const fail = async () => {
    const e = new Error("exit 1") as Error & { stdout: string };
    e.stdout = JSON.stringify({ outcome: "failed", message: "not found" });
    throw e;
  };
  const r = await runPluginAction(ctx, { kind: "enable", id: "fmt@team", scope: "project" }, fail);
  assert.equal(r.ok, false);
  assert.equal(r.message, "not found");
  const noop = async () => {
    const e = new Error("exit 1") as Error & { stdout: string };
    e.stdout = JSON.stringify({ outcome: "failed", message: "already enabled", failureCode: "already_in_goal_state" });
    throw e;
  };
  assert.equal((await runPluginAction(ctx, { kind: "enable", id: "fmt@team", scope: "project" }, noop)).ok, true);
  const log = await readPluginLog(ctx);
  assert.equal(log.length, 2);
  assert.ok(log.every((e) => !e.ok && !e.backup));
  await assert.rejects(undoPluginAction(ctx, log[0].at, fail));
  await assert.rejects(undoPluginAction(ctx, log[1].at, fail));
  assert.deepEqual(await readdir(join(root, "forge")), ["plugin-log.json"]);
});

test("only plugins installed here can be changed, and only new ones installed", async () => {
  const { checkAgainstReport, pluginActionScope } = await import("./claude-plugin-actions");
  const base = { version: "1", enabled: true, errors: [], notes: [], components: { skills: [], agents: [], commands: [], hooks: [], mcpServers: [], lspServers: [], outputStyles: [] } };
  const user = { ...base, id: "fmt@team", name: "fmt", marketplace: "team", origin: "marketplace" as const, scope: "user" };
  const here = { ...user, scope: "project", projectPath: ctx.project };
  const other = { ...user, id: "lint@team", scope: "local", projectPath: join(root, "elsewhere") };
  const org = { ...user, id: "sec@team", requiredByOrganization: true };
  const managed = { ...user, id: "corp@team", scope: "managed" };
  const inline = { ...user, id: "dev@inline", marketplace: "inline", origin: "inline" as const, scope: "session" };
  const synced = { ...user, id: "notes@synced", marketplace: "synced", origin: "synced" as const, scope: "synced" };
  assert.equal(pluginActionScope(user, ""), "user");
  assert.equal(pluginActionScope(here, ctx.project), "project");
  assert.equal(pluginActionScope(here, ""), null);
  assert.equal(pluginActionScope(other, ctx.project), null);
  for (const p of [org, managed, inline]) assert.equal(pluginActionScope(p, ctx.project), null, p.id);
  assert.equal(pluginActionScope(synced, ""), "user");

  const report = { plugins: [user, here, other, org, synced], marketplaces: [] };
  checkAgainstReport({ kind: "disable", id: "fmt@team", scope: "project" }, report, ctx.project);
  checkAgainstReport({ kind: "install", id: "fmt@team", scope: "local" }, report, ctx.project);
  checkAgainstReport({ kind: "enable", id: "notes@synced", scope: "user" }, report, ctx.project);
  assert.throws(() => checkAgainstReport({ kind: "install", id: "fmt@team", scope: "user" }, report, ctx.project));
  assert.throws(() => checkAgainstReport({ kind: "uninstall", id: "lint@team", scope: "local" }, report, ctx.project));
  assert.throws(() => checkAgainstReport({ kind: "disable", id: "sec@team", scope: "user" }, report, ctx.project));
  assert.throws(() => checkAgainstReport({ kind: "uninstall", id: "notes@synced", scope: "user" }, report, ctx.project));
});

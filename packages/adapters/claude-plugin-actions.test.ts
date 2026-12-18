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
  assert.ok(entry.backups?.length);
  assert.equal(await readFile(entry.backups![0], "utf8"), '{"theme":"dark"}\n');
  if (process.platform !== "win32") assert.equal((await stat(entry.backups![0])).mode & 0o777, 0o600);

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
  assert.ok(log.every((e) => !e.ok && !e.backups));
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
  const markets = { plugins: [], marketplaces: [{ name: "team", source: "github" }, { name: "org-lib", source: "claudeai" }] };
  checkAgainstReport({ target: "marketplace", kind: "update", name: "team" }, markets, "");
  checkAgainstReport({ target: "marketplace", kind: "add", source: "a/b", scope: "user" }, markets, "");
  assert.throws(() => checkAgainstReport({ target: "marketplace", kind: "remove", name: "org-lib" }, markets, ""));
  assert.throws(() => checkAgainstReport({ target: "marketplace", kind: "remove", name: "gone" }, markets, ""));
});

test("marketplace actions: sources safe to pass as one argument, names, arguments", async () => {
  const { checkMarketplaceAction, marketplaceActionArgs } = await import("./claude-plugin-actions");
  for (const source of ["acme/tools", "acme/tools#v2", "https://git.example.com/team/plugins.git", "git@github.com:acme/tools.git", "./local-market", "~/m/marketplace.json", "C:\\m\\x"])
    assert.equal(checkMarketplaceAction({ kind: "add", source, scope: "user" }, false).source, source);
  for (const source of ["", "--claudeai", "-x", "a b", "a&b", "a|b", "a\"b", "a%PATH%", "a^b", "a<b", "a!b", "a\nb"])
    assert.throws(() => checkMarketplaceAction({ kind: "add", source, scope: "user" }, true), JSON.stringify(source));
  assert.throws(() => checkMarketplaceAction({ kind: "add", source: "acme/tools", scope: "project" }, false));
  assert.throws(() => checkMarketplaceAction({ kind: "remove", name: "bad name" }, true));
  assert.throws(() => checkMarketplaceAction({ kind: "rename", name: "team" }, true));
  assert.deepEqual(marketplaceActionArgs(checkMarketplaceAction({ kind: "add", source: "acme/tools", scope: "local" }, true)), ["plugin", "marketplace", "add", "acme/tools", "--scope", "local", "--json"]);
  assert.deepEqual(marketplaceActionArgs(checkMarketplaceAction({ kind: "remove", name: "team", scope: "user" }, true)), ["plugin", "marketplace", "remove", "team", "--json"]);
  assert.deepEqual(marketplaceActionArgs({ target: "marketplace", kind: "update", name: "team" }), ["plugin", "marketplace", "update", "team", "--json"]);
});

test("marketplace add records the new name; undo removes it only while none of its plugins is installed", async () => {
  const { canUndo } = await import("./claude-plugin-actions");
  let markets = [{ name: "old", source: "github", repo: "x/old" }];
  let plugins: { id: string }[] = [];
  const calls: string[][] = [];
  const run = async (args: string[]) => {
    calls.push(args);
    if (args[1] === "marketplace" && args[2] === "list") return JSON.stringify(markets);
    if (args[1] === "list") return JSON.stringify(plugins.map((p) => ({ ...p, version: "1", scope: "user", enabled: true, installPath: "/x" })));
    if (args[2] === "add") markets = [...markets, { name: "acme", source: "github", repo: "acme/tools" }];
    if (args[2] === "remove") markets = markets.filter((m) => m.name !== args[3]);
    return ok(args[2]);
  };
  await runPluginAction(ctx, { target: "marketplace", kind: "add", source: "acme/tools", scope: "user" }, run);
  let [entry] = await readPluginLog(ctx);
  assert.equal(entry.added, "acme");
  assert.ok(canUndo(entry));

  plugins = [{ id: "fmt@acme" }];
  await assert.rejects(undoPluginAction(ctx, entry.at, run), /installed/);
  plugins = [{ id: "fmt@other" }];
  assert.equal((await undoPluginAction(ctx, entry.at, run)).ok, true);
  assert.deepEqual(calls.at(-1), ["plugin", "marketplace", "remove", "acme", "--scope", "user", "--json"]);
  const log = await readPluginLog(ctx);
  [entry] = log;
  assert.equal(entry.undoneAt, log[1].at);
  assert.ok(!canUndo(log[1]));

  // A remove has no undo; an add of a marketplace already there records no name.
  await runPluginAction(ctx, { target: "marketplace", kind: "remove", name: "old" }, run);
  markets = [{ name: "acme", source: "github", repo: "acme/tools" }];
  await runPluginAction(ctx, { target: "marketplace", kind: "add", source: "acme/tools", scope: "user" }, async (args) => (args[2] === "list" ? JSON.stringify(markets) : ok("add")));
  const after = await readPluginLog(ctx);
  assert.ok(!canUndo(after[2]));
  assert.equal(after[3].added, undefined);
  assert.ok(!canUndo(after[3]));
});

// Plugin changes through the official CLI (#6, #7): plans, backups, history, undo.
// The CLI is a fake runner here; the real one was checked by hand (see plugin-ops.ts).
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PathContext } from "../types";
import { cleanOp, commandText, planPluginOp, planPluginUndo, readPluginHistory, runPluginOp, markPluginUndone, type PluginCliRunner } from "./plugin-ops";

let root: string, home: string, project: string, ctx: PathContext;
const calls: { args: string[]; cwd: string }[] = [];
let reply = { code: 0, stdout: '{"outcome":"ok"}\n', stderr: "" };
const run: PluginCliRunner = async (args, cwd) => {
  calls.push({ args, cwd });
  return reply;
};

async function put(path: string, content: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content));
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-plugin-ops-"));
  home = join(root, "home");
  project = join(root, "proj");
  await mkdir(project, { recursive: true });
  ctx = { home, project, env: { KITROOM_HOME: join(root, "kitroom") } };
  calls.length = 0;
  reply = { code: 0, stdout: '{"outcome":"ok"}\n', stderr: "" };
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("arguments are fixed, never skip a confirmation, and keep data on uninstall", async () => {
  assert.equal(commandText({ kind: "install", plugin: "a@m", scope: "user" }), "claude plugin install a@m --scope user --json");
  assert.equal(commandText({ kind: "uninstall", plugin: "a@m", scope: "local" }), "claude plugin uninstall a@m --scope local --keep-data --json");
  assert.equal(commandText({ kind: "marketplaceAdd", source: "acme/plugins", scope: "user" }), "claude plugin marketplace add acme/plugins --scope user --json");
  for (const kind of ["install", "uninstall", "enable", "disable", "update"] as const) {
    const plan = await planPluginOp(ctx, { kind, plugin: "a@m", scope: "user" });
    assert.ok(!/(^| )(-y|--yes|--accept-command)( |$)/.test(plan.command), plan.command);
  }
});

test("refuses unsafe input", async () => {
  const bad = [
    { kind: "install", plugin: "a", scope: "user" },
    { kind: "install", plugin: "-x@m", scope: "user" },
    { kind: "install", plugin: "a@m; rm -rf /", scope: "user" },
    { kind: "install", plugin: "a@m", scope: "managed" },
    { kind: "marketplaceAdd", source: "--help", scope: "user" },
    { kind: "marketplaceAdd", source: "a b", scope: "user" },
    { kind: "marketplaceAdd", source: "https://user:pw@example.com/m.git", scope: "user" },
    { kind: "marketplaceAdd", source: "acme/x & calc", scope: "user" },
    { kind: "marketplaceRemove", name: "../x" },
    { kind: "rm" },
  ];
  for (const b of bad) assert.throws(() => cleanOp(ctx, b), Error, JSON.stringify(b));
  assert.throws(() => cleanOp({ ...ctx, project: "" }, { kind: "enable", plugin: "a@m", scope: "project" }), /project/);
});

test("project scope runs in the project, backs up the shared file, and undo runs the opposite", async () => {
  const settings = join(project, ".claude/settings.json");
  await put(settings, { enabledPlugins: { "a@m": true }, theme: "dark" });
  const plan = await planPluginOp(ctx, { kind: "disable", plugin: "a@m", scope: "project" });
  assert.equal(plan.cwd, project);
  assert.deepEqual(plan.files, [settings]);
  assert.ok(plan.notes.includes("team"));
  const record = await runPluginOp(ctx, plan, run);
  assert.deepEqual(calls[0], { args: ["plugin", "disable", "a@m", "--scope", "project", "--json"], cwd: project });
  const backups = join(root, "kitroom", "backups", "plugins", plan.id);
  assert.deepEqual(JSON.parse(await readFile(join(backups, "0.bak"), "utf8")).theme, "dark");
  assert.deepEqual((await readdir(backups)).sort(), ["0.bak", "files.json"]);

  // Undo from the global view still acts on that project.
  const undo = await planPluginUndo({ ...ctx, project: "" }, record.id);
  assert.deepEqual(undo.op, { kind: "enable", plugin: "a@m", scope: "project" });
  assert.equal(undo.cwd, project);
  await runPluginOp(ctx, undo, run);
  await markPluginUndone(ctx, record.id);
  await assert.rejects(planPluginUndo(ctx, record.id), /already undone/);
  assert.equal((await readPluginHistory(ctx)).length, 2);
});

test("a failed command is reported with the CLI's message and not recorded", async () => {
  reply = { code: 1, stdout: '{"outcome":"failed","message":"Plugin \\"x\\" not found"}\n', stderr: "" };
  const plan = await planPluginOp(ctx, { kind: "install", plugin: "x@m", scope: "user" });
  await assert.rejects(runPluginOp(ctx, plan, run), /not found/);
  assert.deepEqual(await readPluginHistory(ctx), []);
  reply = { code: 1, stdout: '{"outcome":"failed","message":"Run again with --accept-command <sha256> to confirm"}\n', stderr: "" };
  await assert.rejects(runPluginOp(ctx, await planPluginOp(ctx, { kind: "install", plugin: "x@m", scope: "user" }), run), /\/plugin/);
});

test("marketplaces: add is undone by removing the name the CLI reports; remove is undone by adding the source back", async () => {
  reply = { code: 0, stdout: '{"outcome":"ok","marketplace":"acme"}\n', stderr: "" };
  const added = await runPluginOp(ctx, await planPluginOp(ctx, { kind: "marketplaceAdd", source: "acme/plugins", scope: "user" }), run);
  assert.deepEqual(added.reverse, { kind: "marketplaceRemove", name: "acme" });

  const known = join(home, ".claude/plugins/known_marketplaces.json");
  await put(known, { acme: { source: { source: "github", repo: "acme/plugins" } }, secret: { source: { source: "git", url: "https://u:t@example.com/m.git" } } });
  assert.deepEqual((await planPluginOp(ctx, { kind: "marketplaceRemove", name: "acme" })).reverse, { kind: "marketplaceAdd", source: "acme/plugins", scope: "user" });
  const secret = await planPluginOp(ctx, { kind: "marketplaceRemove", name: "secret" });
  assert.equal(secret.reverse, null);
  assert.ok(secret.notes.includes("no-undo-source"));
  assert.equal((await planPluginOp(ctx, { kind: "update", plugin: "a@m", scope: "user" })).reverse, null);
});

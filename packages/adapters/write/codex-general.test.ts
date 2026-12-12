// Codex config.toml top-level `model` (codex-general.ts). Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parse as parseToml } from "smol-toml";
import type { PathContext } from "../types";
import { codexGeneralPath, importCodexGeneral, readCodexGeneral, saveCodexGeneral, setCodexMcpOff, setCodexModel, unmanageCodexGeneral } from "./codex-general";
import { saveMcpServer } from "./config-store";
import { detectDrift } from "./drift";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, undo, type PipelineRunners } from "./pipeline";

let root: string, home: string, ctx: PathContext, config: string;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

const USER_CONFIG = `# my Codex settings
model = "gpt-5" # pinned
approval_policy = "on-request"
profile = "work"

[profiles.work]
model = "o3"

[mcp_servers.docs]
command = "docs-mcp"
`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-codex-general-"));
  home = join(root, "home");
  ctx = { home, project: "", env: { KITROOM_HOME: join(root, "forge") } };
  config = join(home, ".codex/config.toml");
});

afterEach(() => rm(root, { recursive: true, force: true }));

const pending = async () => (await preview(ctx, runners)).changes.filter((c) => c.action !== "unchanged");

test("setCodexModel changes only the top-level model line", () => {
  const out = setCodexModel(USER_CONFIG, "gpt-5-codex");
  assert.equal(out, USER_CONFIG.replace('model = "gpt-5" # pinned', 'model = "gpt-5-codex" # pinned'));
  assert.equal((parseToml(out) as { profiles: { work: { model: string } } }).profiles.work.model, "o3", "a table's model is not the top-level one");
  assert.equal(setCodexModel(USER_CONFIG, "gpt-5"), USER_CONFIG, "same value: text untouched");
  assert.equal(setCodexModel(USER_CONFIG, undefined), USER_CONFIG.replace('model = "gpt-5" # pinned\n', ""));
});

test("setCodexModel keeps a comment at the end of the model line and the key's spelling", () => {
  assert.equal(setCodexModel('model = "a"  # main model\nx = 1\n', "b"), 'model = "b"  # main model\nx = 1\n');
  assert.equal(setCodexModel("'model' = 'a' # note\n", "b"), "'model' = \"b\" # note\n");
  // A '#' inside the value is not a comment.
  assert.equal(setCodexModel('model = "a#1"\n', "b"), 'model = "b"\n');
  // Removing the key drops the whole line, comment included.
  assert.equal(setCodexModel('model = "a" # c\nx = 1\n', undefined), "x = 1\n");
});

test("setCodexModel adds the key before the first table and keeps line endings", () => {
  assert.equal(setCodexModel(null, "gpt-5"), 'model = "gpt-5"\n');
  assert.equal(setCodexModel(null, undefined), "");
  assert.equal(setCodexModel('approval_policy = "never"\n\n[mcp_servers.a]\ncommand = "a"\n', "m"), 'approval_policy = "never"\nmodel = "m"\n\n[mcp_servers.a]\ncommand = "a"\n');
  assert.equal(setCodexModel('[mcp_servers.a]\ncommand = "a"\n', "m"), 'model = "m"\n\n[mcp_servers.a]\ncommand = "a"\n');
  assert.equal(setCodexModel('a = 1\r\n[t]\r\nb = 2\r\n', "m"), 'a = 1\r\nmodel = "m"\r\n[t]\r\nb = 2\r\n');
  assert.equal(setCodexModel('x = 1', "m"), 'x = 1\nmodel = "m"\n');
  // Quotes and backslashes are escaped.
  assert.equal((parseToml(setCodexModel(null, 'a"b\\c')) as { model: string }).model, 'a"b\\c');
});

test("setCodexModel skips table headers inside multi-line strings and refuses what it cannot change safely", () => {
  const text = 'notice = """\n[not a table]\nmodel = "x"\n"""\n\n[t]\nk = 1\n';
  const out = setCodexModel(text, "m");
  const plain = (t: string) => JSON.parse(JSON.stringify(parseToml(t))) as Record<string, unknown>;
  assert.deepEqual(plain(out), { ...plain(text), model: "m" });
  assert.ok(out.includes('[not a table]\nmodel = "x"\n"""'), "the string is untouched");
  assert.throws(() => setCodexModel("not = = toml", "m"), /not valid TOML/);
  assert.throws(() => setCodexModel("model = 3\n", "m"), /not text/);
});

test("import takes the current model; apply right after changes nothing", async () => {
  await put(config, USER_CONFIG);
  assert.deepEqual(await importCodexGeneral(ctx), { model: "gpt-5" });
  assert.deepEqual(await pending(), []);
});

test("a new model changes only that line, with MCP output too; undo restores; drift sees outside edits", async () => {
  await put(config, USER_CONFIG);
  await importCodexGeneral(ctx);
  await saveMcpServer(ctx, { name: "fs", transport: "stdio", command: "fs-mcp", targets: ["codex"] });
  await saveCodexGeneral(ctx, { model: "gpt-5-codex" });
  const set = await preview(ctx, runners);
  const change = set.changes.find((c) => c.path === config)!;
  assert.equal(change.action, "modify");
  const after = JSON.parse(JSON.stringify(parseToml(change.after!))) as Record<string, unknown>;
  assert.equal(after.model, "gpt-5-codex");
  assert.equal(after.approval_policy, "on-request");
  assert.equal(after.profile, "work");
  assert.deepEqual(after.profiles, { work: { model: "o3" } });
  assert.ok((after.mcp_servers as Record<string, unknown>).fs, "Kitroom's MCP server is written too");

  const m = await apply(ctx, set, runners);
  assert.deepEqual(await pending(), []);
  assert.deepEqual(await detectDrift(ctx), []);

  // Someone else changes an unmanaged key: not a drift. The model: a drift.
  const text = await readFile(config, "utf8");
  await writeFile(config, text.replace('approval_policy = "on-request"', 'approval_policy = "never"'));
  assert.deepEqual(await detectDrift(ctx), []);
  await writeFile(config, text.replace('model = "gpt-5-codex"', 'model = "o4-mini"'));
  assert.deepEqual((await detectDrift(ctx)).map((d) => d.path), [config]);
  await writeFile(config, text);

  await undo(ctx, m.id, runners);
  assert.equal(await readFile(config, "utf8"), USER_CONFIG);
});

test("clearing the model removes the key; stopping management leaves the file alone; projects work too", async () => {
  await put(config, USER_CONFIG);
  await saveCodexGeneral(ctx, {});
  const set = await preview(ctx, runners);
  assert.equal(set.changes.find((c) => c.path === config)!.after, USER_CONFIG.replace('model = "gpt-5" # pinned\n', ""));

  await unmanageCodexGeneral(ctx);
  assert.equal(await readCodexGeneral(ctx), null);
  assert.deepEqual(await pending(), []);

  await assert.rejects(saveCodexGeneral(ctx, { model: "a\nb" }), /one line/);

  const project = join(home, "work", "app");
  await mkdir(project, { recursive: true });
  ctx = { ...ctx, project };
  await saveCodexGeneral(ctx, { model: "gpt-5" });
  assert.match(codexGeneralPath(ctx), /projects/);
  const p = (await preview(ctx, runners)).changes.find((c) => c.path === join(project, ".codex/config.toml"))!;
  assert.equal(p.action, "create");
  assert.equal(p.after, 'model = "gpt-5"\n');
});

test("setCodexMcpOff adds and removes only the enabled = false tables", () => {
  const text = '# project\n[mcp_servers.local]\ncommand = "x"\n';
  const off = setCodexMcpOff(text, ["github", "my.docs"]);
  assert.equal(off, '# project\n[mcp_servers.local]\ncommand = "x"\n\n[mcp_servers.github]\nenabled = false\n\n[mcp_servers."my.docs"]\nenabled = false\n');
  assert.equal(setCodexMcpOff(off, ["github", "my.docs"]), off, "already right: text untouched");
  assert.equal(setCodexMcpOff(off, []), text, "back to the original");
  // A server the project defines is never turned into an off table, nor removed.
  assert.equal(setCodexMcpOff(text, ["local"]), text);
  // A table with more than enabled = false is the user's: kept.
  const mine = '[mcp_servers.github]\nenabled = false\nstartup_timeout_sec = 5\n';
  assert.equal(setCodexMcpOff(mine, []), mine);
  assert.equal(setCodexMcpOff(null, []), "");
  assert.equal(setCodexMcpOff(null, ["a"]), "[mcp_servers.a]\nenabled = false\n");
});

test("project: turning a global server off writes .codex/config.toml; saving the model keeps the list; undo restores", async () => {
  const project = join(root, "proj");
  await mkdir(project, { recursive: true });
  const pctx = { ...ctx, project };
  const file = join(project, ".codex/config.toml");
  await put(file, 'model = "o3"\n');
  await importCodexGeneral(pctx);
  await saveCodexGeneral(pctx, { model: "o3", mcpOff: ["github"] });
  await saveCodexGeneral(pctx, { model: "o4" });
  assert.deepEqual(await readCodexGeneral(pctx), { model: "o4", mcpOff: ["github"] });
  const set = await preview(pctx, runners);
  const m = await apply(pctx, set, runners);
  assert.equal(await readFile(file, "utf8"), 'model = "o4"\n\n[mcp_servers.github]\nenabled = false\n');
  assert.deepEqual((await preview(pctx, runners)).changes.filter((c) => c.action !== "unchanged"), []);
  assert.deepEqual(await detectDrift(pctx), []);
  await undo(pctx, m.id, runners);
  assert.equal(await readFile(file, "utf8"), 'model = "o3"\n');
  // Importing again picks up an off table that is already there.
  await unmanageCodexGeneral(pctx);
  await put(file, '[mcp_servers.docs]\nenabled = false\n');
  assert.deepEqual(await importCodexGeneral(pctx), { mcpOff: ["docs"] });
  await assert.rejects(saveCodexGeneral(ctx, { mcpOff: ["x"] }), /one project/);
});

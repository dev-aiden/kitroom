import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { PathContext } from "../types";
import { buildLocalSettings, localState, readStoredLocal, saveLocal } from "./claude-local";
import { adoptDrift, detectDrift } from "./drift";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, undo, type PipelineRunners } from "./pipeline";

const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };
import { saveSkill } from "./store";

let ctx: PathContext;
beforeEach(async () => {
  const home = await mkdtemp(join(tmpdir(), "kitroom-local-"));
  const project = join(home, "app");
  await mkdir(project);
  ctx = { home, project, env: { KITROOM_HOME: join(home, ".kitroom") } };
});
afterEach(() => rm(ctx.home, { recursive: true, force: true }));

async function put(path: string, text: string) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, text);
}

test("only 'off' entries and disabledMcpjsonServers change; the rest stays", () => {
  const before = `${JSON.stringify({ theme: "dark", skillOverrides: { a: "off", b: "name-only", c: "off" }, permissions: { allow: ["Read"] } }, null, 2)}\n`;
  const after = JSON.parse(buildLocalSettings(before, { skills: ["c", "d"], mcpjson: ["db"] })!);
  assert.deepEqual(after, { theme: "dark", skillOverrides: { b: "name-only", c: "off", d: "off" }, permissions: { allow: ["Read"] }, disabledMcpjsonServers: ["db"] });
  // Same lists in another order: the file is kept as it is.
  const same = `{"disabledMcpjsonServers":["y","x"],"skillOverrides":{"q":"off"}}`;
  assert.equal(buildLocalSettings(same, { skills: ["q"], mcpjson: ["x", "y"] }), same);
  // Nothing off and no file: nothing to write. Empty lists remove the keys.
  assert.equal(buildLocalSettings(null, { skills: [], mcpjson: [] }), null);
  assert.deepEqual(JSON.parse(buildLocalSettings(`{"skillOverrides":{"a":"off"},"disabledMcpjsonServers":["db"],"x":1}`, { skills: [], mcpjson: [] })!), { x: 1 });
});

test("state lists the skills and servers here, and starts from the file", async () => {
  await put(join(ctx.home, ".claude", "skills", "lint", "SKILL.md"), "---\nname: lint\ndescription: L\n---\nx\n");
  await put(join(ctx.project, ".claude", "skills", "deploy", "SKILL.md"), "---\nname: deploy\ndescription: D\n---\nx\n");
  await put(join(ctx.project, ".mcp.json"), JSON.stringify({ mcpServers: { db: { command: "db" } } }));
  await put(join(ctx.home, ".claude.json"), JSON.stringify({ mcpServers: { web: { command: "web" } } }));
  await put(join(ctx.project, ".claude", "settings.local.json"), JSON.stringify({ skillOverrides: { lint: "off" } }));
  await saveSkill({ ...ctx, project: "" }, { name: "notes", description: "N", body: "x", targets: ["claude"] });
  const s = await localState(ctx);
  assert.equal(s.managed, false);
  assert.deepEqual(s.off, { skills: ["lint"], mcpjson: [] });
  assert.deepEqual(s.skills, [
    { name: "deploy", from: "project" },
    { name: "lint", from: "global" },
    { name: "notes", from: "global" },
  ]);
  assert.deepEqual(s.mcpjson, ["db"]);
  assert.deepEqual(s.otherMcp, ["web"]);
  await assert.rejects(saveLocal(ctx, { skills: ["bad name"], mcpjson: [] }));
  await assert.rejects(localState({ ...ctx, project: "" }));
});

test("apply writes settings.local.json with preview and backup; outside edits show as drift", async () => {
  const file = join(ctx.project, ".claude", "settings.local.json");
  await put(file, `${JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }, null, 2)}\n`);
  await saveLocal(ctx, { skills: ["lint"], mcpjson: ["db"] });
  assert.deepEqual(await readStoredLocal(ctx), { skills: ["lint"], mcpjson: ["db"] });
  const plan = await preview(ctx, runners);
  const change = plan.changes.find((c) => c.path === file);
  assert.equal(change?.action, "modify");
  const m = await apply(ctx, plan, runners);
  const applied = await readFile(file, "utf8");
  assert.deepEqual(JSON.parse(applied), { permissions: { allow: ["Bash(ls)"] }, skillOverrides: { lint: "off" }, disabledMcpjsonServers: ["db"] });
  assert.ok((await preview(ctx, runners)).changes.every((c) => c.action === "unchanged"));

  // Claude Code saves other keys here too: not an outside edit.
  const now = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify({ ...now, permissions: { allow: ["Bash(ls)", "Read"] } }));
  assert.deepEqual(await detectDrift(ctx), []);
  await writeFile(file, JSON.stringify({ ...now, skillOverrides: {} }));
  assert.deepEqual((await detectDrift(ctx)).map((d) => d.target), [{ kind: "claudeLocal" }]);
  await adoptDrift(ctx, file);
  assert.deepEqual(await readStoredLocal(ctx), { skills: [], mcpjson: ["db"] });
  assert.deepEqual(await detectDrift(ctx), []);

  // Undo puts the file back as it was before the apply.
  await writeFile(file, applied);
  await undo(ctx, m.id, runners);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { permissions: { allow: ["Bash(ls)"] } });
});

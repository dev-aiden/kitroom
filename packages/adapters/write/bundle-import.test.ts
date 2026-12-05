import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { PathContext } from "../types";
import { buildBundle, bundleCandidates, type KitroomBundle } from "./bundle";
import { choiceKey, commitBundleImport, parseBundle, planBundleImport, type BundleChoices } from "./bundle-import";
import { readStoredGeneral, saveManagedGeneral } from "./claude-general";
import { hooksPath, readStoredHooks } from "./claude-hooks";
import { readManagedMcp, saveMcpServer } from "./config-store";
import { nodeWorkerRunner } from "./node-runner";
import { readManagedPermissions, saveManagedPermissions } from "./permissions";
import { preview } from "./pipeline";
import { forgePaths, listAgents, listSkills, saveAgent, saveSkill } from "./store";

let root: string, a: PathContext, b: PathContext, bundle: KitroomBundle;

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-bimport-"));
  a = { home: join(root, "a"), project: "", env: {} };
  b = { home: join(root, "b"), project: "", env: {} };
  // The sender's settings.
  await saveAgent(a, { name: "rev", description: "Team reviewer", body: "Team review rules.", targets: ["claude", "codex"] });
  await saveAgent(a, { name: "tester", description: "Writes tests", body: "Write tests.", targets: ["claude"] });
  await saveSkill(a, { name: "lint", description: "Lints", body: "Lint.", targets: ["claude"] });
  await writeFile(join(forgePaths(a).skills, "lint", "notes.md"), "notes\n");
  await saveMcpServer(a, { name: "github", transport: "stdio", command: "npx", args: ["-y", "gh"], env: { GITHUB_TOKEN: "SENDER_SECRET" }, targets: ["claude"] });
  await saveMcpServer(a, { name: "docs", transport: "http", url: "https://docs.example.com/mcp", targets: ["claude"] });
  await saveManagedPermissions(a, { allow: ["Bash(npm test:*)"], ask: ["Bash(git push:*)"], deny: ["Read(./.env)"] });
  await put(hooksPath(a), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } }));
  await saveManagedGeneral(a, { model: "opus", env: { TEAM: "${TEAM}" } });
  bundle = parseBundle(JSON.stringify(await buildBundle(a, await bundleCandidates(a), { name: "Team" })));

  // The receiver: own agent "rev", MCP managed, permissions only in settings.json.
  await saveAgent(b, { name: "rev", description: "My reviewer", body: "My review rules.", targets: ["claude"] });
  await saveMcpServer(b, { name: "db", transport: "stdio", command: "db-mcp", targets: ["claude"] });
  await put(join(b.home, ".claude", "settings.json"), JSON.stringify({ theme: "dark", permissions: { allow: ["Bash(ls:*)"], deny: ["Bash(npm test:*)"] } }));
  await saveManagedGeneral(b, { model: "sonnet" });
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("parseBundle refuses files that are not bundles or point outside Kitroom's originals", () => {
  assert.throws(() => parseBundle("nope"), /not JSON/);
  assert.throws(() => parseBundle(JSON.stringify({ format: "x" })), /not a Kitroom bundle/);
  assert.throws(() => parseBundle(JSON.stringify({ format: "kitroom-bundle", version: 99, files: {} })), /newer Kitroom/);
  const bad = (path: string) => () => parseBundle(JSON.stringify({ format: "kitroom-bundle", version: 1, files: { [path]: "x" } }));
  for (const p of ["../x.md", "subagents/../../x.md", "/etc/passwd", "subagents\\\\x.md", "state.json", "skills/synced/SKILL.md", "subagents/bad name.md"]) {
    assert.throws(bad(p), /does not import/, p);
  }
  assert.throws(bad("skills/lint/notes.md"), /no SKILL.md/);
});

test("plan: new items, a differing agent, MCP merged by server, permissions merged with what is in use", async () => {
  const plan = await planBundleImport(b, bundle, {});
  const by = Object.fromEntries(plan.items.map((i) => [choiceKey(i), i]));
  assert.deepEqual(
    plan.items.map((i) => `${choiceKey(i)}=${i.status}`),
    ["agent:rev=differs", "agent:tester=new", "skill:lint=new", "mcp:docs=new", "mcp:github=new", "permissions:permissions=differs", "hooks:hooks=adds", "general:general=differs"],
  );
  assert.deepEqual(plan.imported, ["permissions", "hooks"]);
  assert.deepEqual(plan.commands, [{ event: "Stop", command: "say done" }]);
  assert.deepEqual(by["mcp:github"]!.secrets, [{ field: "env.GITHUB_TOKEN", variable: "GITHUB_TOKEN" }]);
  // Kept by default: the receiver's own agent stays.
  assert.equal(by["agent:rev"]!.after, by["agent:rev"]!.before);
  assert.ok(!JSON.stringify(plan).includes("SENDER_SECRET"));
});

test("commit: chosen items land in the originals; conflicts follow the choice; secrets are filled in", async () => {
  const plan = await planBundleImport(b, bundle, {});
  const choices: BundleChoices = { "mcp:docs": { include: false, overwrite: false }, "general:general": { include: true, overwrite: true } };
  const r = await commitBundleImport(b, bundle, choices, { "mcp:github:GITHUB_TOKEN": "MY_TOKEN" }, plan.token);
  assert.ok(r.items.some((i) => i.id === "tester"));

  assert.equal((await listAgents(b)).find((x) => x.name === "rev")?.body.trim(), "My review rules.");
  assert.ok((await listAgents(b)).some((x) => x.name === "tester"));
  assert.deepEqual((await listSkills(b)).find((s) => s.name === "lint")?.files, ["notes.md"]);
  const mcp = await readManagedMcp(b);
  assert.deepEqual(mcp?.map((s) => s.name), ["db", "github"]);
  assert.deepEqual(mcp?.find((s) => s.name === "github")?.env, { GITHUB_TOKEN: "MY_TOKEN" });
  if (process.platform !== "win32") assert.equal((await stat(join(forgePaths(b).source, "mcp.jsonc"))).mode & 0o777, 0o600);
  // Bash(npm test:*) was denied here; without overwrite it stays denied.
  assert.deepEqual(await readManagedPermissions(b), { allow: ["Bash(ls:*)"], ask: ["Bash(git push:*)"], deny: ["Bash(npm test:*)", "Read(./.env)"] });
  assert.deepEqual(await readStoredHooks(b), { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] });
  // No value typed for TEAM: the reference stays.
  assert.deepEqual(await readStoredGeneral(b), { model: "opus", env: { TEAM: "${TEAM}" } });

  // The tools are untouched until the usual preview & apply, which works.
  assert.equal(JSON.parse(await readFile(join(b.home, ".claude", "settings.json"), "utf8")).theme, "dark");
  const set = await preview(b, { worker: nodeWorkerRunner, claude: null });
  assert.ok(set.changes.some((c) => c.path.endsWith(join("agents", "tester.md")) && c.action === "create"));
});

test("overwrite replaces a whole item; leaving a kind out does not start managing it", async () => {
  const plan = await planBundleImport(b, bundle, {});
  const out = Object.fromEntries(plan.items.map((i) => [choiceKey(i), { include: false, overwrite: false }]));
  out["agent:rev"] = { include: true, overwrite: true };
  await commitBundleImport(b, bundle, out, {}, plan.token);
  assert.equal((await listAgents(b)).find((x) => x.name === "rev")?.body.trim(), "Team review rules.");
  assert.equal(await readManagedPermissions(b), null, "permissions were only imported for the plan");
  assert.equal(await readStoredHooks(b), null);
  assert.deepEqual((await readManagedMcp(b))?.map((s) => s.name), ["db"]);
});

test("commit refuses when the originals changed after planning", async () => {
  const plan = await planBundleImport(b, bundle, {});
  await saveAgent(b, { name: "new-one", description: "x", body: "x", targets: ["claude"] });
  await assert.rejects(commitBundleImport(b, bundle, {}, {}, plan.token), /changed since/);
});

test("keybindings cannot go into a project", async () => {
  const p: PathContext = { ...b, project: join(b.home, "work", "app") };
  await mkdir(p.project, { recursive: true });
  const kb = parseBundle(JSON.stringify({ format: "kitroom-bundle", version: 1, files: { "claude-keybindings.json": JSON.stringify({ bindings: [] }) } }));
  const plan = await planBundleImport(p, kb, {});
  assert.equal(plan.items[0]?.unavailable, "project-keybindings");
});

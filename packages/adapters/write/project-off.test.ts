// Turning a global skill or MCP server off in one project (#10). Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readClaude } from "../claude/read";
import { readCodex } from "../codex/read";
import { buildScopeMap } from "../scope-map";
import type { PathContext } from "../types";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, type PipelineRunners } from "./pipeline";
import { offInDeny, readProjectOff, setProjectOff } from "./project-off";
import { saveManagedPermissions } from "./permissions";

let root: string, home: string, app: string, ctx: PathContext;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

async function put(path: string, content: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content));
}
const skill = (name: string) => `---\nname: ${name}\ndescription: ${name}\n---\nbody\n`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-off-"));
  home = join(root, "home");
  app = join(home, "work", "app");
  await mkdir(app, { recursive: true });
  ctx = { home, project: app, env: { KITROOM_HOME: join(root, "kitroom") } };
  await put(join(home, ".claude/skills/deploy/SKILL.md"), skill("deploy"));
  await put(join(home, ".claude.json"), { mcpServers: { docs: { command: "docs" } } });
  await put(join(home, ".codex/config.toml"), '[mcp_servers.docs]\ncommand = "docs"\n');
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("a skill is off only when both of its deny rules are there", () => {
  assert.deepEqual(offInDeny(["Skill(a)", "Skill(a *)", "Skill(b)", "mcp__docs", "mcp__docs__read", "Bash"]), { skills: ["a"], mcp: ["docs"] });
});

test("turning items off keeps the project's other rules, applies to both tools and shows on the map", async () => {
  await put(join(app, ".claude/settings.json"), { permissions: { allow: ["Bash(npm test:*)"] }, theme: "dark" });
  await setProjectOff(ctx, { tool: "claude", kind: "skill", name: "deploy", off: true });
  await setProjectOff(ctx, { tool: "claude", kind: "mcp", name: "docs", off: true });
  await setProjectOff(ctx, { tool: "codex", kind: "mcp", name: "docs", off: true });
  assert.deepEqual(await readProjectOff(ctx), { claude: { skills: ["deploy"], mcp: ["docs"] }, codex: { mcp: ["docs"] } });

  await apply(ctx, await preview(ctx, runners), runners);
  const settings = JSON.parse(await readFile(join(app, ".claude/settings.json"), "utf8"));
  assert.deepEqual(settings.permissions.allow, ["Bash(npm test:*)"]);
  assert.deepEqual([...settings.permissions.deny].sort(), ["Skill(deploy *)", "Skill(deploy)", "mcp__docs"]);
  assert.equal(settings.theme, "dark");
  assert.equal(await readFile(join(app, ".codex/config.toml"), "utf8"), "[mcp_servers.docs]\nenabled = false\n");
  assert.deepEqual((await preview(ctx, runners)).changes.filter((c) => c.action !== "unchanged"), []);

  const map = await buildScopeMap({ ...ctx, project: "" }, ["claude", "codex"], { claude: readClaude, codex: readCodex }, [app]);
  assert.equal(map.current, app);
  const row = (kind: string, name: string) => map.rows.find((r) => r.kind === kind && r.name === name)!;
  assert.deepEqual(row("skill", "deploy").projects[app], [{ tool: "claude", via: "off" }]);
  assert.deepEqual(row("mcp", "docs").projects[app], [{ tool: "claude", via: "off" }, { tool: "codex", via: "off" }]);

  // Back on: the rules and the table go away again.
  await setProjectOff(ctx, { tool: "claude", kind: "skill", name: "deploy", off: false });
  await setProjectOff(ctx, { tool: "codex", kind: "mcp", name: "docs", off: false });
  assert.deepEqual(await readProjectOff(ctx), { claude: { skills: [], mcp: ["docs"] }, codex: { mcp: [] } });
});

test("refuses what it cannot do", async () => {
  await assert.rejects(setProjectOff(ctx, { tool: "codex", kind: "skill", name: "deploy", off: true }), /no per-project switch/);
  await assert.rejects(setProjectOff(ctx, { tool: "claude", kind: "skill", name: "tools:ship", off: true }), /cannot be turned off/);
  await assert.rejects(setProjectOff({ ...ctx, project: "" }, { tool: "claude", kind: "mcp", name: "docs", off: true }), /project/);
  await saveManagedPermissions(ctx, { allow: ["mcp__docs"], ask: [], deny: [] });
  await assert.rejects(setProjectOff(ctx, { tool: "claude", kind: "mcp", name: "docs", off: true }), /allow or ask/);
});

test("Claude Code's own switches (/mcp, /skills) show on the map too", async () => {
  await put(join(home, ".claude.json"), { mcpServers: { docs: { command: "docs" } }, projects: { [app]: { disabledMcpServers: ["docs"] } } });
  await put(join(app, ".claude/settings.local.json"), { skillOverrides: { deploy: "off" } });
  const map = await buildScopeMap({ ...ctx, project: "" }, ["claude"], { claude: readClaude }, [app]);
  assert.deepEqual(map.rows.find((r) => r.name === "deploy")!.projects[app], [{ tool: "claude", via: "off" }]);
  assert.deepEqual(map.rows.find((r) => r.name === "docs")!.projects[app], [{ tool: "claude", via: "off" }]);
});

test("with the project's MCP managed too, the off table stays and is not reported as an unmanaged server", async () => {
  const { saveMcpServer } = await import("./config-store");
  await saveMcpServer(ctx, { name: "db", transport: "stdio", command: "db", args: [], env: {}, targets: ["claude", "codex"] } as never);
  await setProjectOff(ctx, { tool: "codex", kind: "mcp", name: "docs", off: true });
  const set = await preview(ctx, runners);
  assert.ok(!set.warnings.some((w) => w.kind === "unmanaged-mcp"), JSON.stringify(set.warnings));
  await apply(ctx, set, runners);
  const text = await readFile(join(app, ".codex/config.toml"), "utf8");
  assert.match(text, /\[mcp_servers\.db\]/);
  assert.match(text, /\[mcp_servers\.docs\]\nenabled = false\n/);
  assert.deepEqual((await preview(ctx, runners)).changes.filter((c) => c.action !== "unchanged"), []);
});

test("before Kitroom manages the parts, the project's files say what is off", async () => {
  await put(join(app, ".claude/settings.json"), { permissions: { deny: ["Skill(deploy)", "Skill(deploy *)"] } });
  await put(join(app, ".codex/config.toml"), "[mcp_servers.docs]\nenabled = false\n");
  assert.deepEqual(await readProjectOff(ctx), { claude: { skills: ["deploy"], mcp: [] }, codex: { mcp: ["docs"] } });
});

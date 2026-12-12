// Where items apply (#8, #9). Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readClaude } from "./claude/read";
import { readCodex } from "./codex/read";
import { buildScopeMap, knownProjects } from "./scope-map";
import type { PathContext } from "./types";
import { projectId } from "./write/store";

let root: string, home: string, ctx: PathContext, app: string, web: string;

async function put(path: string, content: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content));
}
const skill = (name: string) => `---\nname: ${name}\ndescription: ${name}\n---\nbody\n`;
const remember = (project: string) => put(join(root, "kitroom", "projects", projectId(project), "project.json"), { path: project });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-scope-"));
  home = join(root, "home");
  ctx = { home, project: "", env: { KITROOM_HOME: join(root, "kitroom") } };
  app = join(home, "work", "app");
  web = join(home, "work", "web");
  await mkdir(app, { recursive: true });
  await mkdir(web, { recursive: true });
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("known projects: only ones Kitroom opened, gone folders counted apart", async () => {
  await remember(app);
  await remember(join(home, "gone"));
  assert.deepEqual(await knownProjects(ctx), { projects: [app], missing: 1 });
  // The project chosen now is added even if Kitroom never managed it.
  const map = await buildScopeMap(ctx, [], {}, [web, join(home, "nope")]);
  assert.deepEqual(map.projects, [app, web]);
});

test("rows show global items once and what each project adds or turns off", async () => {
  await remember(app);
  await remember(web);
  // global: a Claude skill, a shared skill in Codex too, a user MCP server
  await put(join(home, ".claude/skills/review/SKILL.md"), skill("review"));
  await put(join(home, ".agents/skills/review/SKILL.md"), skill("review"));
  await put(join(home, ".claude.json"), { mcpServers: { docs: { command: "docs" } }, projects: { [app]: { mcpServers: { db: { command: "db" } } } } });
  // project app: its own skill and a local MCP server; web: a Codex-only skill
  await put(join(app, ".claude/skills/deploy/SKILL.md"), skill("deploy"));
  await put(join(web, ".agents/skills/lint/SKILL.md"), skill("lint"));
  // a plugin on for the user, turned off in web
  const pdir = join(home, ".claude/plugins/cache/m/tools/1");
  await put(join(home, ".claude/plugins/installed_plugins.json"), { plugins: { "tools@m": [{ scope: "user", installPath: pdir }] } });
  await put(join(pdir, "skills/ship/SKILL.md"), skill("ship"));
  await put(join(home, ".claude/settings.json"), { enabledPlugins: { "tools@m": true } });
  await put(join(web, ".claude/settings.json"), { enabledPlugins: { "tools@m": false } });

  const map = await buildScopeMap(ctx, ["claude", "codex"], { claude: readClaude, codex: readCodex });
  assert.deepEqual(map.projects, [app, web]);
  const get = (kind: string, name: string) => map.rows.find((r) => r.kind === kind && r.name === name);

  assert.deepEqual(get("skill", "review"), { kind: "skill", name: "review", global: [{ tool: "claude", via: "global" }, { tool: "codex", via: "global" }], projects: {} });
  assert.deepEqual(get("skill", "deploy")?.projects, { [app]: [{ tool: "claude", via: "project" }] });
  assert.deepEqual(get("skill", "deploy")?.global, []);
  assert.deepEqual(get("skill", "lint")?.projects, { [web]: [{ tool: "codex", via: "project" }] });
  assert.deepEqual(get("skill", "tools:ship"), {
    kind: "skill",
    name: "tools:ship",
    global: [{ tool: "claude", via: "plugin", plugin: "tools@m" }],
    projects: { [web]: [{ tool: "claude", via: "pluginOff", plugin: "tools@m" }] },
  });
  assert.deepEqual(get("mcp", "docs")?.global, [{ tool: "claude", via: "global" }]);
  assert.deepEqual(get("mcp", "db")?.projects, { [app]: [{ tool: "claude", via: "local" }] });
  assert.deepEqual(map.rows.map((r) => r.kind), [...map.rows.map((r) => r.kind)].sort((a, b) => ["skill", "agent", "mcp"].indexOf(a) - ["skill", "agent", "mcp"].indexOf(b)));
  assert.doesNotMatch(JSON.stringify(map), /"command"/);
});

test("a plugin installed only for one project shows up there", async () => {
  await remember(app);
  const pdir = join(home, ".claude/plugins/cache/m/team/1");
  await put(join(home, ".claude/plugins/installed_plugins.json"), { plugins: { "team@m": [{ scope: "project", installPath: pdir, projectPath: app }] } });
  await put(join(pdir, "agents/helper.md"), "x");
  await put(join(app, ".claude/settings.json"), { enabledPlugins: { "team@m": true } });
  const map = await buildScopeMap(ctx, ["claude"], { claude: readClaude });
  assert.deepEqual(map.rows, [{ kind: "agent", name: "team:helper", global: [], projects: { [app]: [{ tool: "claude", via: "plugin", plugin: "team@m" }] } }]);
});

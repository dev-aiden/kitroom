import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { PluginReport } from "./claude-plugins";
import { itemPlaces, knownProjects, projectReach, reachNames } from "./reach";
import { ensureForgeDirs, saveSkill } from "./write/store";

let home: string;
let proj: string;
let other: string;
const env = (): Record<string, string> => ({ KITROOM_HOME: join(home, ".kitroom") });

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "kitroom-reach-"));
  proj = join(home, "work", "app");
  other = join(home, "work", "site");
  await mkdir(proj, { recursive: true });
  await mkdir(other, { recursive: true });
});
afterEach(() => rm(home, { recursive: true, force: true }));

async function put(path: string, text: string) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, text);
}
const skill = (dir: string, name: string) => put(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${name} skill\n---\nDo it.\n`);

async function setUp() {
  await skill(join(home, ".claude", "skills"), "lint");
  await skill(join(home, ".claude", "skills"), "review");
  await skill(join(proj, ".claude", "skills"), "deploy");
  await skill(join(other, ".claude", "skills"), "lint");
  await put(join(proj, ".claude", "agents", "helper.md"), "---\nname: helper\ndescription: Helps\n---\nHelp.\n");
  await put(join(proj, ".mcp.json"), JSON.stringify({ mcpServers: { db: { command: "db-server", env: { PASSWORD: "value-not-shown" } } } }));
  await saveSkill({ home, project: "", env: env() }, { name: "lint", description: "lint skill", body: "Do it.", targets: ["claude"] });
  for (const p of [proj, other]) await ensureForgeDirs({ home, project: p, env: env() });
}

test("known projects: Kitroom's project folders that still exist", async () => {
  await setUp();
  const gone = join(home, "gone");
  await mkdir(gone);
  await ensureForgeDirs({ home, project: gone, env: env() });
  await rm(gone, { recursive: true });
  assert.deepEqual(await knownProjects({ home, project: "", env: env() }), [proj, other].sort());
});

test("one project: global, project and plugin items with where they come from", async () => {
  await setUp();
  const plugins = {
    plugins: [
      { id: "tools@m", name: "tools", scope: "user", enabled: true, components: { skills: ["fmt"], agents: [], mcpServers: ["api"], commands: [], hooks: false } },
      { id: "off@m", name: "off", scope: "user", enabled: false, components: { skills: ["x"], agents: [], mcpServers: [], commands: [], hooks: false } },
      { id: "here@m", name: "here", scope: "project", projectPath: proj, enabled: true, components: { skills: [], agents: ["bot"], mcpServers: [], commands: [], hooks: false } },
      { id: "there@m", name: "there", scope: "project", projectPath: other, enabled: true, components: { skills: ["y"], agents: [], mcpServers: [], commands: [], hooks: false } },
    ],
    marketplaces: [],
  } as unknown as PluginReport;
  const r = await projectReach(home, env(), proj, ["claude"], plugins);
  const rows = r.items.map((i) => `${i.kind} ${i.name} ${i.from}${i.kitroom ? " kitroom" : ""}${i.plugin ? ` ${i.plugin}` : ""}`);
  assert.deepEqual(rows, [
    "skill deploy project",
    "skill lint global kitroom",
    "skill review global",
    "skill tools:fmt plugin tools@m",
    "agent helper project",
    "agent here:bot plugin here@m",
    "mcp db project",
    "mcp tools:api plugin tools@m",
  ]);
  assert.ok(!JSON.stringify(r).includes("value-not-shown"));

  const failed = await projectReach(home, env(), proj, ["claude"], { error: "claude not found" });
  assert.equal(failed.pluginError, "claude not found");
  assert.ok(!failed.items.some((i) => i.from === "plugin"));
});

test("one item: every place a tool has it", async () => {
  await setUp();
  const places = await itemPlaces(home, env(), [proj, other], ["claude"], "skill", "lint");
  assert.deepEqual(
    places.map((p) => `${p.project ?? "global"} ${p.from}${p.kitroom ? " kitroom" : ""}`),
    ["global global kitroom", `${other} project`],
  );
  assert.deepEqual(await itemPlaces(home, env(), [proj, other], ["claude"], "mcp", "db").then((x) => x.map((p) => p.project)), [proj]);

  const names = await reachNames(home, env(), [proj, other], ["claude"]);
  assert.deepEqual(names.skill, ["deploy", "lint", "review"]);
  assert.deepEqual(names.agent, ["helper"]);
  assert.deepEqual(names.mcp, ["db"]);
});

// Profiles (#41): save Kitroom's lists under a name and switch in one step.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PathContext } from "../types";
import { readManagedMcp, saveMcpServer } from "./config-store";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, type PipelineRunners } from "./pipeline";
import { deleteProfile, listProfiles, PREVIOUS_PROFILE, saveProfile, switchProfile } from "./profiles";
import { forgePaths, listAgents, saveAgent } from "./store";

let root: string, ctx: PathContext;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-profiles-"));
  ctx = { home: join(root, "home"), project: "", env: { KITROOM_HOME: join(root, "forge") } };
});
afterEach(() => rm(root, { recursive: true, force: true }));

const names = async () => (await listAgents(ctx)).map((a) => a.name);

test("save, switch, edit marker, switch back, delete", async () => {
  await saveAgent(ctx, { name: "reviewer", description: "Reviews", body: "Review.", targets: ["claude", "codex"] });
  await saveMcpServer(ctx, { name: "db", transport: "stdio", command: "db-mcp", env: { DB_PASSWORD: "PROFILE_SECRET" }, targets: ["codex"] });
  const work = await saveProfile(ctx, "Work");
  assert.deepEqual([work.name, work.active, work.counts], ["Work", true, { agents: 1, skills: 0, mcp: true, rule: false, claude: false }]);
  // Secrets are kept as they are, user-only.
  const mcpCopy = join(forgePaths(ctx).scopeRoot, "profiles", work.id, "source", "mcp.jsonc");
  assert.match(await readFile(mcpCopy, "utf8"), /PROFILE_SECRET/);
  if (process.platform !== "win32") assert.equal((await stat(mcpCopy)).mode & 0o777, 0o600);

  // A side-project setup: different agent, no MCP.
  await rm(join(forgePaths(ctx).source, "mcp.jsonc"));
  await rm(join(forgePaths(ctx).agents, "reviewer.md"));
  await saveAgent(ctx, { name: "hacker", description: "Hacks", body: "Hack.", targets: ["claude"] });
  assert.equal((await listProfiles(ctx)).find((p) => p.id === work.id)!.activeEdited, true);
  const side = await saveProfile(ctx, "Side");

  await switchProfile(ctx, work.id, "Before switching");
  assert.deepEqual(await names(), ["reviewer"]);
  assert.equal((await readManagedMcp(ctx))![0]!.env!.DB_PASSWORD, "PROFILE_SECRET");
  const list = await listProfiles(ctx);
  assert.deepEqual(list.map((p) => `${p.name}:${p.auto}:${p.active}`), ["Side:false:false", "Work:false:true", "Before switching:true:false"]);

  // Taking the switch back restores the side setup, and "previous" now holds Work.
  await switchProfile(ctx, PREVIOUS_PROFILE, "Before switching");
  assert.deepEqual(await names(), ["hacker"]);
  assert.equal(await readManagedMcp(ctx), null);
  assert.equal((await listProfiles(ctx)).find((p) => p.auto)!.counts.agents, 1);

  // Saving under an existing name replaces it.
  await saveProfile(ctx, "Side");
  assert.equal((await listProfiles(ctx)).filter((p) => p.name === "Side").length, 1);
  assert.equal((await listProfiles(ctx)).find((p) => p.name === "Side")!.id, side.id);

  await deleteProfile(ctx, work.id);
  assert.ok(!(await listProfiles(ctx)).some((p) => p.id === work.id));
  await assert.rejects(switchProfile(ctx, "../x", "x"), /Unknown profile/);
  await assert.rejects(saveProfile(ctx, " "), /name/);
});

test("the next apply removes items the profile does not have, and leaves kinds it does not manage", async () => {
  await saveAgent(ctx, { name: "reviewer", description: "Reviews", body: "Review.", targets: ["claude"] });
  const work = await saveProfile(ctx, "Work");
  await saveAgent(ctx, { name: "extra", description: "Extra", body: "Extra.", targets: ["claude"] });
  await saveMcpServer(ctx, { name: "db", transport: "stdio", command: "db-mcp", targets: ["codex"] });
  await apply(ctx, await preview(ctx, runners), runners);

  await switchProfile(ctx, work.id, "Before switching");
  const set = await preview(ctx, runners);
  const touched = set.changes.filter((c) => c.action !== "unchanged").map((c) => `${c.action} ${c.path.slice(ctx.home.length).replaceAll("\\", "/")}`);
  // "extra" goes; MCP is not managed in the profile, so config.toml is left alone.
  assert.deepEqual(touched, ["delete /.claude/agents/extra.md"]);
});

// Differences between Claude Code and Codex, and matching them (#38).
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PathContext } from "../types";
import { readManagedMcp, readManagedRule } from "./config-store";
import { nodeWorkerRunner } from "./node-runner";
import { matchParity, parityReport } from "./parity";
import { apply, preview, type PipelineRunners } from "./pipeline";
import { listAgents, listSkills, saveAgent } from "./store";

let root: string, home: string, project: string, ctx: PathContext;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-parity-"));
  home = join(root, "home");
  project = join(home, "work", "app");
  ctx = { home, project, env: { KITROOM_HOME: join(root, "forge") } };
  // Claude only (tool file), Codex only (tool file), both, and a Kitroom item for Claude only.
  await put(join(project, ".claude/agents/rev.md"), "---\nname: rev\ndescription: Reviews\n---\nReview.\n");
  await put(join(project, ".codex/agents/plan.toml"), 'name = "plan"\ndescription = "Plans"\ndeveloper_instructions = "Plan."\n');
  await put(join(project, ".claude/agents/both.md"), "---\nname: both\ndescription: Both\n---\nBoth.\n");
  await put(join(project, ".codex/agents/both.toml"), 'name = "both"\ndescription = "Both"\ndeveloper_instructions = "Both."\n');
  await saveAgent(ctx, { name: "mine", description: "Mine", body: "Mine.", targets: ["claude"] });
  await put(join(project, ".agents/skills/fix/SKILL.md"), "---\nname: fix\ndescription: Fixes\n---\nFix.\n");
  await put(join(project, ".agents/skills/fix/notes.md"), "Notes.\n");
  await put(join(project, "CLAUDE.md"), "# Rules\n");
  await put(join(project, ".mcp.json"), JSON.stringify({ mcpServers: { db: { command: "db-mcp" }, docs: { type: "http", url: "https://docs.example.com/mcp" } } }));
  await put(join(project, ".codex/config.toml"), '[mcp_servers.docs]\nurl = "https://docs.example.com/mcp"\n');
});
afterEach(() => rm(root, { recursive: true, force: true }));

const summary = async () =>
  Object.fromEntries((await parityReport(ctx)).map((g) => [g.kind, { ...g.counts, only: g.only.map((i) => `${i.name}:${i.tool}:${i.managed ? "m" : "f"}`) }]));

test("counts what each tool has and lists items only one has", async () => {
  assert.deepEqual(await summary(), {
    agent: { claude: 3, codex: 2, only: ["mine:claude:m", "plan:codex:f", "rev:claude:f"] },
    skill: { claude: 0, codex: 1, only: ["fix:codex:f"] },
    rule: { claude: 1, codex: 0, only: ["rule:claude:f"] },
    mcp: { claude: 2, codex: 1, only: ["db:claude:f"] },
  });
});

test("matching adds the missing tool (importing first) and the next apply writes it", async () => {
  for (const [kind, name] of [["agent", "mine"], ["agent", "plan"], ["agent", "rev"], ["skill", "fix"], ["rule", "rule"], ["mcp", "db"]] as const) {
    await matchParity(ctx, kind, name);
  }
  const s = await summary();
  assert.deepEqual(Object.values(s).map((g) => g.only), [[], [], [], []]);
  assert.deepEqual((await listAgents(ctx)).map((a) => `${a.name}:${a.targets.join("+")}`), ["mine:claude+codex", "plan:codex+claude", "rev:claude+codex"]);
  assert.deepEqual((await listSkills(ctx))[0]!.files, ["notes.md"]);
  assert.deepEqual((await readManagedRule(ctx))!.targets.sort(), ["claude", "codex"]);
  // Every MCP server was brought in, so applying keeps "docs".
  assert.deepEqual((await readManagedMcp(ctx))!.map((m) => `${m.name}:${m.targets.sort().join("+")}`), ["db:claude+codex", "docs:claude+codex"]);

  await apply(ctx, await preview(ctx, runners), runners);
  assert.match(await readFile(join(project, ".claude/agents/plan.md"), "utf8"), /Plan\./);
  assert.match(await readFile(join(project, ".codex/agents/rev.toml"), "utf8"), /Review\./);
  assert.match(await readFile(join(project, ".claude/skills/fix/notes.md"), "utf8"), /Notes/);
  assert.match(await readFile(join(project, "AGENTS.md"), "utf8"), /# Rules/);
  assert.match(await readFile(join(project, ".codex/config.toml"), "utf8"), /mcp_servers\.db[\s\S]*mcp_servers\.docs|mcp_servers\.docs[\s\S]*mcp_servers\.db/);
  assert.deepEqual(Object.values(await summary()).map((g) => g.only), [[], [], [], []]);
});

test("refuses items that are not one-sided or cannot be imported", async () => {
  await assert.rejects(matchParity(ctx, "agent", "both"), /not-found/);
  await put(join(project, ".codex/agents/odd.toml"), 'name = "odd"\ndeveloper_instructions = "No description."\n');
  await assert.rejects(matchParity(ctx, "agent", "odd"), /no-description/);
});

// Import conflicts (#39): same name, different content in Claude Code and Codex.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PathContext } from "../types";
import { readManagedMcp, readManagedRule } from "./config-store";
import { importAgents, importMcp, importRule, importSkills } from "./import";
import { listImportConflicts, resolveImportConflict } from "./import-conflicts";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, type PipelineRunners } from "./pipeline";
import { listAgents, listSkills, saveAgent } from "./store";

let root: string, home: string, project: string, ctx: PathContext;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-conflicts-"));
  home = join(root, "home");
  project = join(home, "work", "app");
  ctx = { home, project, env: { KITROOM_HOME: join(root, "forge") } };
  await put(join(project, ".claude/agents/rev.md"), "---\nname: rev\ndescription: Reviews code\n---\nClaude review rules.\n");
  await put(join(project, ".codex/agents/rev.toml"), 'name = "rev"\ndescription = "Reviews code"\ndeveloper_instructions = "Codex review rules."\n');
  await put(join(project, ".claude/agents/same.md"), "---\nname: same\ndescription: Same\n---\nSame.\n");
  await put(join(project, ".codex/agents/same.toml"), 'name = "same"\ndescription = "Same"\ndeveloper_instructions = "Same."\n');
  await put(join(project, ".claude/skills/fix/SKILL.md"), "---\nname: fix\ndescription: Fix things\n---\nClaude fix.\n");
  await put(join(project, ".agents/skills/fix/SKILL.md"), "---\nname: fix\ndescription: Fix bugs\n---\nCodex fix.\n");
  await put(join(project, "CLAUDE.md"), "# Claude rules\n");
  await put(join(project, "AGENTS.md"), "# Codex rules\n");
  await put(join(project, ".mcp.json"), JSON.stringify({ mcpServers: { db: { command: "db-mcp", env: { DB_PASSWORD: "CLAUDE_SECRET" } } } }));
  await put(join(project, ".codex/config.toml"), '[mcp_servers.db]\ncommand = "db-mcp"\n\n[mcp_servers.db.env]\nDB_PASSWORD = "CODEX_SECRET"\n');
  await importAgents(ctx);
  await importSkills(ctx);
  await importRule(ctx);
  await importMcp(ctx);
});
afterEach(() => rm(root, { recursive: true, force: true }));

test("lists differing items with Claude Code's version in use, values masked", async () => {
  const list = await listImportConflicts(ctx);
  assert.deepEqual(list.map((c) => `${c.kind}:${c.name}:${c.using}`), ["agent:rev:claude", "skill:fix:claude", "rule:AGENTS.md:claude", "mcp:db:claude"]);
  const agent = list.find((c) => c.kind === "agent")!;
  assert.match(agent.claude, /Claude review rules/);
  assert.match(agent.codex, /Codex review rules/);
  const mcp = list.find((c) => c.kind === "mcp")!;
  assert.doesNotMatch(mcp.claude + mcp.codex, /SECRET/);
  assert.match(mcp.codex, /differs/);
});

test("picking Codex's version changes only Kitroom's item; apply then writes it to both", async () => {
  await resolveImportConflict(ctx, "agent", "rev", "codex");
  await resolveImportConflict(ctx, "skill", "fix", "codex");
  await resolveImportConflict(ctx, "rule", "AGENTS.md", "codex");
  await resolveImportConflict(ctx, "mcp", "db", "codex");
  assert.equal((await listAgents(ctx)).find((a) => a.name === "rev")!.body.trim(), "Codex review rules.");
  const skill = (await listSkills(ctx)).find((s) => s.name === "fix")!;
  assert.deepEqual([skill.description, skill.body.trim()], ["Fix bugs", "Codex fix."]);
  assert.equal((await readManagedRule(ctx))!.body, "# Codex rules\n");
  assert.equal((await readManagedMcp(ctx))!.find((s) => s.name === "db")!.env!.DB_PASSWORD, "CODEX_SECRET");
  // Still listed until applied, now with Codex's version in use; switching back works.
  assert.ok((await listImportConflicts(ctx)).every((c) => c.using === "codex"));
  await resolveImportConflict(ctx, "agent", "rev", "claude");
  await resolveImportConflict(ctx, "agent", "rev", "codex");

  await apply(ctx, await preview(ctx, runners), runners);
  assert.match(await readFile(join(project, ".claude/agents/rev.md"), "utf8"), /Codex review rules/);
  assert.equal(await readFile(join(project, "CLAUDE.md"), "utf8"), "# Codex rules\n");
  assert.match(await readFile(join(project, ".mcp.json"), "utf8"), /CODEX_SECRET/);
  assert.deepEqual(await listImportConflicts(ctx), []);
});

test("an item edited in Kitroom since is not listed, and unknown items are refused", async () => {
  const rev = (await listAgents(ctx)).find((a) => a.name === "rev")!;
  await saveAgent(ctx, { ...rev, body: "My own rules." }, "rev");
  assert.ok(!(await listImportConflicts(ctx)).some((c) => c.name === "rev"));
  await assert.rejects(resolveImportConflict(ctx, "agent", "rev", "codex"), /no longer differs/);
  await assert.rejects(resolveImportConflict(ctx, "agent", "same", "codex"), /no longer differs/);
});

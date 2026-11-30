// Files changed outside Kitroom after an apply. Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PathContext } from "../types";
import { importHooks } from "./claude-hooks";
import { saveOutputStyle } from "./claude-output-styles";
import { adoptDrift, detectDrift } from "./drift";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, undo, type PipelineRunners } from "./pipeline";
import { listAgents, listSkills, writeAgent, writeSkill } from "./store";

let root: string, project: string, ctx: PathContext;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };
const rel = (p: string) => p.slice(project.length + 1).replaceAll("\\", "/");

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-drift-"));
  const home = join(root, "home");
  project = join(home, "work", "app");
  await mkdir(project, { recursive: true });
  // Project scope: no Claude CLI needed for anything.
  ctx = { home, project, env: { KITROOM_HOME: join(root, "forge") } };
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function applyAll() {
  return apply(ctx, await preview(ctx, runners), runners);
}

test("edits outside Kitroom are listed and marked in the preview; tool rewrites of other settings are not", async () => {
  await writeAgent(ctx, { name: "rev", description: "Reviews", body: "Review it.", tools: ["Read"], targets: ["claude", "codex"] });
  await mkdir(join(project, ".claude"), { recursive: true });
  await writeFile(join(project, ".claude/settings.json"), `{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"say done"}]}]}}\n`);
  await importHooks(ctx);
  await saveOutputStyle(ctx, { id: "plain", keepCodingInstructions: false, body: "Be plain." });
  await applyAll();
  assert.deepEqual(await detectDrift(ctx), []);

  // Claude Code saves other settings into settings.json: not Kitroom's part.
  await writeFile(join(project, ".claude/settings.json"), `{"theme":"dark","hooks":{"Stop":[{"hooks":[{"type":"command","command":"say done"}]}]}}\n`);
  assert.deepEqual(await detectDrift(ctx), []);

  await writeFile(join(project, ".claude/agents/rev.md"), "---\nname: rev\ndescription: Reviews carefully\ntools: Read\n---\nReview it twice.\n");
  await rm(join(project, ".claude/output-styles/plain.md"));
  await writeFile(join(project, ".claude/settings.json"), `{"theme":"dark","hooks":{}}\n`);
  const drift = await detectDrift(ctx);
  assert.deepEqual(
    drift.map((d) => [rel(d.path), d.status, d.target]),
    [
      [".claude/agents/rev.md", "modified", { kind: "agent", name: "rev", tool: "claude" }],
      [".claude/output-styles/plain.md", "deleted", null],
      [".claude/settings.json", "modified", { kind: "claudeSettings" }],
    ],
  );

  const set = await preview(ctx, runners);
  const flagged = set.changes.filter((c) => c.externalEdit).map((c) => [rel(c.path), c.action, c.unmanagedOverwrite]);
  assert.deepEqual(flagged, [
    [".claude/agents/rev.md", "modify", false],
    [".claude/output-styles/plain.md", "create", false],
    [".claude/settings.json", "modify", false],
  ]);
  // Applying puts Kitroom's version back; nothing is left to report.
  await apply(ctx, set, runners);
  assert.deepEqual(await detectDrift(ctx), []);
});

test("keeping the outside version: agent from Claude keeps Codex settings; the other tool gets it on the next apply", async () => {
  await writeAgent(ctx, {
    name: "rev", description: "Reviews", body: "Review it.", model: "sonnet", tools: ["Read"], targets: ["claude", "codex"],
    codexExtra: { sandbox_mode: "read-only" },
  });
  await applyAll();
  await writeFile(join(project, ".claude/agents/rev.md"), "---\nname: rev\ndescription: Reviews carefully\nmodel: opus\ntools: Read, Grep\n---\nReview it twice.\n");
  const [d] = await detectDrift(ctx);
  await adoptDrift(ctx, d!.path);
  assert.deepEqual(await detectDrift(ctx), [], "the kept file is Kitroom's version now");

  const [agent] = await listAgents(ctx);
  assert.equal(agent!.description, "Reviews carefully");
  assert.equal(agent!.body.trim(), "Review it twice.");
  assert.equal(agent!.model, "opus");
  assert.deepEqual(agent!.tools, ["Read", "Grep"]);
  assert.deepEqual(agent!.targets, ["claude", "codex"]);
  assert.deepEqual(agent!.codexExtra, { sandbox_mode: "read-only" });

  // Claude's file is now Kitroom's version; Codex's copy follows on the next apply.
  const set = await preview(ctx, runners);
  assert.deepEqual(set.changes.filter((c) => c.action !== "unchanged").map((c) => rel(c.path)), [".codex/agents/rev.toml"]);
  assert.match(set.changes.find((c) => c.path.endsWith("rev.toml"))!.after!, /Review it twice[\s\S]*sandbox_mode = "read-only"|sandbox_mode = "read-only"[\s\S]*Review it twice/);
});

test("keeping the outside version: skill from Codex keeps Claude-only fields; rules and output styles too", async () => {
  await writeSkill(ctx, { name: "fix", description: "Fix things", body: "Fix.", targets: ["claude", "codex"], argumentHint: "[issue]" });
  const { saveManagedRule } = await import("./config-store");
  await saveManagedRule(ctx, { body: "# Rules\n\nBe kind.\n", targets: ["claude", "codex"] });
  await saveOutputStyle(ctx, { id: "plain", keepCodingInstructions: false, body: "Be plain." });
  await applyAll();

  await writeFile(join(project, ".agents/skills/fix/SKILL.md"), "---\nname: fix\ndescription: Fix bugs\n---\nFix with a test first.\n");
  await writeFile(join(project, "AGENTS.md"), "# Rules\n\nBe kind and brief.\n");
  await writeFile(join(project, ".claude/output-styles/plain.md"), "Be very plain.\n");
  for (const d of await detectDrift(ctx)) await adoptDrift(ctx, d.path);
  assert.deepEqual(await detectDrift(ctx), []);

  const [skill] = await listSkills(ctx);
  assert.equal(skill!.description, "Fix bugs");
  assert.equal(skill!.body.trim(), "Fix with a test first.");
  assert.equal(skill!.argumentHint, "[issue]");
  assert.deepEqual(skill!.targets, ["claude", "codex"]);
  const set = await preview(ctx, runners);
  assert.deepEqual(set.changes.filter((c) => c.action !== "unchanged").map((c) => rel(c.path)), ["CLAUDE.md", ".claude/skills/fix/SKILL.md"].sort());
  assert.equal(await readFile(join(project, ".claude/output-styles/plain.md"), "utf8"), "Be very plain.\n");
});

test("undo keeps the record right: no report after undoing back to an earlier Kitroom version", async () => {
  await mkdir(join(project, ".claude"), { recursive: true });
  await writeFile(join(project, ".claude/settings.json"), `{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"a"}]}]}}\n`);
  await importHooks(ctx);
  await applyAll();
  const { saveManagedHooks } = await import("./claude-hooks");
  await saveManagedHooks(ctx, { Stop: [{ matcher: "", hooks: [{ type: "command", command: "b" }] }] });
  const m = await applyAll();
  await undo(ctx, m.id, runners);
  assert.deepEqual(await detectDrift(ctx), []);
  await assert.rejects(adoptDrift(ctx, join(project, ".mcp.json")), /cannot take/);
});

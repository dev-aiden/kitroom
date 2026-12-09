// The Codex losses listed in the preview, checked against what rulesync really writes.
// If rulesync starts carrying one of these fields over, the matching test fails:
// update lossy.ts so the preview does not warn about something that now works.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";
import type { PathContext } from "../types";
import { saveManagedRule, writeManagedMcp } from "./config-store";
import { codexLoss, CODEX_RULE_MAX_BYTES, ruleImports } from "./lossy";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, type PipelineRunners } from "./pipeline";
import { listAgents, saveAgent, writeAgent, writeSkill } from "./store";

let root: string, ctx: PathContext;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-lossy-"));
  ctx = { home: join(root, "home"), project: "", env: { KITROOM_HOME: join(root, "forge") } };
});
afterEach(() => rm(root, { recursive: true, force: true }));

const after = (set: Awaited<ReturnType<typeof preview>>, end: string) => set.changes.find((c) => c.path.replaceAll("\\", "/").endsWith(end))?.after ?? "";

async function setup() {
  await writeAgent(ctx, {
    name: "rev", description: "Reviews", body: "Review it.", model: "sonnet", tools: ["Read", "Grep"], targets: ["claude", "codex"],
    claudeExtra: { color: "blue", permissionMode: "plan" },
  });
  await writeAgent(ctx, { name: "plain", description: "Plain", body: "Do it.", targets: ["claude", "codex"] });
  await writeSkill(ctx, {
    name: "fix", description: "Fix things", body: "Fix.", targets: ["claude", "codex"], userOnly: true,
    extra: { license: "MIT", claudecode: { "allowed-tools": ["Bash"] } },
  });
  await writeManagedMcp(ctx, [
    { name: "old", transport: "sse", url: "https://x.example/sse", targets: ["claude", "codex"] },
    { name: "api", transport: "http", url: "https://y.example/mcp", targets: ["claude", "codex"],
      headers: { Authorization: "Bearer ${TOKEN}", "X-Key": "${KEY}", "X-Team": "core", "X-Mixed": "Token ${T}" } },
  ]);
}

test("lists what Codex does not get, and rulesync really leaves it out", async () => {
  await setup();
  const set = await preview(ctx, runners);
  assert.deepEqual(set.warnings.find((w) => w.kind === "codex-lossy"), {
    kind: "codex-lossy",
    items: [
      { type: "agent", name: "rev", fields: [{ kind: "tools" }, { kind: "model" }, { kind: "key", key: "permissionMode" }] },
      { type: "skill", name: "fix", fields: [{ kind: "key", key: "license" }, { kind: "key", key: "allowed-tools" }] },
      { type: "mcp", name: "api", fields: [{ kind: "header", name: "X-Mixed" }] },
      { type: "mcp", name: "old", fields: [{ kind: "sse" }] },
    ],
  });

  // Agent: no tool list, model or permission mode in the Codex file (Claude gets them).
  const agent = parseToml(after(set, ".codex/agents/rev.toml"));
  assert.deepEqual(Object.keys(agent).sort(), ["description", "developer_instructions", "name"]);
  assert.match(after(set, ".claude/agents/rev.md"), /tools: .*Read, Grep[\s\S]*permissionMode: plan/);
  // Skill: license and allowed-tools only in Claude's SKILL.md.
  assert.doesNotMatch(after(set, ".agents/skills/fix/SKILL.md"), /license|allowed-tools/);
  assert.match(after(set, ".claude/skills/fix/SKILL.md"), /allowed-tools[\s\S]*license: MIT/);
  // MCP: SSE has no transport marker in Codex; whole ${VAR} headers become env references, mixed ones stay literal.
  const servers = (parseToml(after(set, ".codex/config.toml")) as { mcp_servers: Record<string, Record<string, unknown>> }).mcp_servers;
  assert.deepEqual({ ...servers.old }, { url: "https://x.example/sse" });
  assert.equal(servers.api!.bearer_token_env_var, "TOKEN");
  assert.deepEqual({ ...(servers.api!.env_http_headers as object) }, { "X-Key": "KEY" });
  assert.deepEqual({ ...(servers.api!.http_headers as object) }, { "X-Team": "core", "X-Mixed": "Token ${T}" });
});

test("no warning once the Codex output is already up to date, or for Claude-only items", async () => {
  // Project scope: Claude MCP goes to .mcp.json (global scope needs the Claude CLI).
  const project = join(ctx.home, "work", "app");
  await mkdir(project, { recursive: true });
  ctx = { ...ctx, project };
  await setup();
  await apply(ctx, await preview(ctx, runners), runners);
  assert.equal((await preview(ctx, runners)).warnings.find((w) => w.kind === "codex-lossy"), undefined);

  await writeAgent(ctx, { name: "solo", description: "Claude only", body: "x", tools: ["Read"], targets: ["claude"] });
  assert.equal((await preview(ctx, runners)).warnings.find((w) => w.kind === "codex-lossy"), undefined);
});

test("rule: @imports outside code, and length past what Codex reads", async () => {
  const body = [
    "# Rules",
    "See @README.md and @docs/style.md, also @~/.claude/personal.md.",
    "Mail me at dev@example.com or ping @alice. `@inline/code.md` is code.",
    "```",
    "@fenced/file.md",
    "```",
  ].join("\n");
  assert.deepEqual(ruleImports(body), ["README.md", "docs/style.md", "~/.claude/personal.md"]);

  await saveManagedRule(ctx, { body, targets: ["claude", "codex"] });
  const set = await preview(ctx, runners);
  assert.deepEqual(set.warnings.find((w) => w.kind === "codex-lossy"), {
    kind: "codex-lossy",
    items: [{ type: "rule", name: "AGENTS.md", fields: ["README.md", "docs/style.md", "~/.claude/personal.md"].map((path) => ({ kind: "import", path })) }],
  });
  // rulesync writes the same text: the import line stays a plain line in AGENTS.md.
  assert.match(after(set, ".codex/AGENTS.md"), /See @README\.md and @docs\/style\.md/);

  await saveManagedRule(ctx, { body: "x".repeat(CODEX_RULE_MAX_BYTES + 1), targets: ["claude", "codex"] });
  const [big] = await codexLoss(ctx);
  assert.equal(big?.type, "rule");
  assert.ok(big?.fields.length === 1 && big.fields[0]!.kind === "size" && big.fields[0]!.bytes > CODEX_RULE_MAX_BYTES);
  await saveManagedRule(ctx, { body, targets: ["claude"] });
  assert.deepEqual(await codexLoss(ctx), []);
});

test("codexLoss lists every stored item Codex gets only in part, applied or not", async () => {
  await setup();
  assert.deepEqual(
    (await codexLoss(ctx)).map((i) => `${i.type}:${i.name}`),
    ["agent:rev", "skill:fix", "mcp:api", "mcp:old"],
  );
});

test("per-tool model (#36): Claude Code gets its model, Codex its own model and effort", async () => {
  await writeAgent(ctx, { name: "rev", description: "Reviews", body: "Review it.", model: "opus", targets: ["claude", "codex"], codexExtra: { sandbox_mode: "read-only" } });
  // The renderer sends no extras; the Codex fields are ordinary fields.
  await saveAgent(ctx, { name: "rev", description: "Reviews", body: "Review it.", model: "opus", targets: ["claude", "codex"], codexModel: "gpt-6.2-sol", codexReasoningEffort: "high" }, "rev");
  const set = await preview(ctx, runners);
  assert.match(after(set, ".claude/agents/rev.md"), /model: opus/);
  assert.doesNotMatch(after(set, ".claude/agents/rev.md"), /gpt-6|high/);
  const codex = parseToml(after(set, ".codex/agents/rev.toml"));
  assert.equal(codex.model, "gpt-6.2-sol");
  assert.equal(codex.model_reasoning_effort, "high");
  assert.equal(codex.sandbox_mode, "read-only"); // kept extra
  // A Codex model of its own: the Claude model is not reported as lost.
  assert.equal(set.warnings.find((w) => w.kind === "codex-lossy"), undefined);

  // Clearing the fields removes them from the Codex file.
  await saveAgent(ctx, { name: "rev", description: "Reviews", body: "Review it.", model: "opus", targets: ["claude", "codex"] }, "rev");
  const [rev] = await listAgents(ctx);
  assert.deepEqual([rev!.codexModel, rev!.codexReasoningEffort, rev!.codexExtra], [undefined, undefined, { sandbox_mode: "read-only" }]);
  const cleared = parseToml(after(await preview(ctx, runners), ".codex/agents/rev.toml"));
  assert.equal(cleared.model, undefined);
  assert.equal(cleared.model_reasoning_effort, undefined);
});

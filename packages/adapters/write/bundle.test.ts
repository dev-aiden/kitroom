import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { PathContext } from "../types";
import { buildBundle, bundleCandidates, variableName } from "./bundle";
import { saveManagedGeneral } from "./claude-general";
import { hooksPath } from "./claude-hooks";
import { saveMcpServer, saveManagedRule } from "./config-store";
import { saveAgent, saveSkill, forgePaths } from "./store";

// Built at run time so the repository holds no token-shaped strings.
const GH = "ghp_" + "Z".repeat(36);
let root: string, ctx: PathContext;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-bundle-"));
  ctx = { home: join(root, "home"), project: "", env: {} };
  await saveAgent(ctx, { name: "rev", description: "Reviews", body: "Review the diff.", targets: ["claude", "codex"] });
  await saveAgent(ctx, { name: "leaky", description: "Leaks", body: `Use ${GH}.`, targets: ["claude"] });
  await saveSkill(ctx, { name: "lint", description: "Lints", body: "Lint.", targets: ["claude"] });
  await writeFile(join(forgePaths(ctx).skills, "lint", "rules.md"), "- no var\n");
  await saveManagedRule(ctx, { body: "# Team rules\n", targets: ["claude", "codex"] });
  await saveMcpServer(ctx, {
    name: "github",
    transport: "stdio",
    command: "npx",
    args: ["-y", "server-github", "--api-key=SECRET_ARG", "--token", "SECRET_ARG2"],
    env: { GITHUB_TOKEN: "SECRET_ENV", REF: "${ALREADY}" },
    targets: ["claude", "codex"],
  });
  await saveMcpServer(ctx, {
    name: "docs",
    transport: "http",
    url: "https://docs.example.com/mcp?api_key=SECRET_Q&x=1",
    headers: { Authorization: "Bearer SECRET_H" },
    targets: ["claude"],
  });
  await saveManagedGeneral(ctx, { model: "sonnet", env: { API_KEY: "SECRET_GEN", CLAUDE_CODE_SUBAGENT_MODEL: "haiku" } });
  await mkdir(join(forgePaths(ctx).source), { recursive: true });
  await writeFile(
    hooksPath(ctx),
    JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "http", url: "https://hook.example.com/x?token=SECRET_HQ", headers: { "X-Api-Key": "SECRET_HH" } }, { type: "command", command: "say done" }] }] } }),
  );
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("variableName", () => {
  assert.equal(variableName("github", "api-key"), "GITHUB_API_KEY");
  assert.equal(variableName("9x", "a"), "_9X_A");
});

test("candidates list every managed item, which fields become ${VAR}, and items with tokens", async () => {
  const c = await bundleCandidates(ctx);
  assert.deepEqual(
    c.map((x) => `${x.kind}:${x.id}`),
    ["agent:leaky", "agent:rev", "skill:lint", "rule:rule", "mcp:docs", "mcp:github", "hooks:hooks", "general:general"],
  );
  assert.deepEqual(c.find((x) => x.id === "leaky")?.blocked, ["github"]);
  assert.deepEqual(c.find((x) => x.id === "github")?.secrets, [
    { field: "args[2]", variable: "GITHUB_API_KEY" },
    { field: "args[4]", variable: "GITHUB_TOKEN" },
    { field: "env.GITHUB_TOKEN", variable: "GITHUB_TOKEN_2" },
  ]);
  assert.ok(!JSON.stringify(c).includes("SECRET_"), "no values in candidates");
});

test("a bundle carries the files and no secret values", async () => {
  const all = (await bundleCandidates(ctx)).filter((x) => !x.blocked);
  const b = await buildBundle(ctx, all, { name: "Team setup", description: "For new hires" });
  assert.equal(b.format, "kitroom-bundle");
  assert.equal(b.version, 1);
  assert.deepEqual(Object.keys(b.files).sort(), [
    "claude-hooks.json",
    "claude-settings.json",
    "mcp.jsonc",
    "rules/root.md",
    "skills/lint/SKILL.md",
    "skills/lint/rules.md",
    "subagents/rev.md",
  ]);
  const text = JSON.stringify(b);
  assert.ok(!text.includes("SECRET_"), "every secret value is replaced");
  const mcp = JSON.parse(b.files["mcp.jsonc"]!).mcpServers;
  assert.deepEqual(mcp.github.args, ["-y", "server-github", "--api-key=${GITHUB_API_KEY}", "--token", "${GITHUB_TOKEN}"]);
  assert.deepEqual(mcp.github.env, { GITHUB_TOKEN: "${GITHUB_TOKEN_2}", REF: "${ALREADY}" });
  assert.equal(mcp.docs.url, "https://docs.example.com/mcp?api_key=${DOCS_API_KEY}&x=1");
  assert.deepEqual(mcp.docs.headers, { Authorization: "Bearer ${DOCS_AUTHORIZATION}" });
  assert.deepEqual(JSON.parse(b.files["claude-settings.json"]!).env, { API_KEY: "${API_KEY}", CLAUDE_CODE_SUBAGENT_MODEL: "haiku" }, "model names stay as written");
  const hook = JSON.parse(b.files["claude-hooks.json"]!).hooks.Stop[0].hooks;
  assert.equal(hook[0].url, "https://hook.example.com/x?token=${HOOK_TOKEN}");
  assert.deepEqual(hook[0].headers, { "X-Api-Key": "${HOOK_HEADER_X_API_KEY}" });
  assert.equal(hook[1].command, "say done");
  assert.ok(b.secrets.some((s) => s.item.id === "general" && s.field === "env.API_KEY" && s.variable === "API_KEY"));
});

test("only chosen MCP servers go into mcp.jsonc", async () => {
  const b = await buildBundle(ctx, [{ kind: "mcp", id: "docs" }], { name: "x" });
  assert.deepEqual(Object.keys(JSON.parse(b.files["mcp.jsonc"]!).mcpServers), ["docs"]);
  assert.deepEqual(b.items, [{ kind: "mcp", id: "docs" }]);
});

test("an item with a token, or an empty choice, is refused", async () => {
  await assert.rejects(buildBundle(ctx, [{ kind: "agent", id: "leaky" }], { name: "x" }), /contain a token/);
  await assert.rejects(buildBundle(ctx, [], { name: "x" }), /at least one/);
  await assert.rejects(buildBundle(ctx, [{ kind: "agent", id: "rev" }], { name: `team ${GH}` }), /still contains a token/);
});

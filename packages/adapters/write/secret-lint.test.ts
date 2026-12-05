import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { PathContext } from "../types";
import { nodeWorkerRunner } from "./node-runner";
import { preview } from "./pipeline";
import { findTokens, mcpHasLiteralSecret, newTokens, unignoredEnvFiles } from "./secret-lint";
import { saveAgent } from "./store";
import { saveMcpServer } from "./config-store";

// Built at run time so the repository itself holds no token-shaped strings.
const GH = "ghp_" + "A".repeat(36);
const ANT = "sk-ant-" + "b".repeat(30);
const AWS = "AKIA" + "Q".repeat(16);

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

test("findTokens: well-known formats only", () => {
  assert.deepEqual(findTokens(`token: ${GH}`), ["github"]);
  assert.deepEqual(findTokens(`key=${ANT}`), ["anthropic"]);
  assert.deepEqual(findTokens(`${AWS} and -----BEGIN OPENSSH PRIVATE KEY-----`), ["private-key", "aws"]);
  assert.deepEqual(findTokens("Use ${GITHUB_TOKEN}. sk-short, ghp_abc, task-ant-tool"), []);
});

test("newTokens: a token already in the file is not news", () => {
  assert.deepEqual(newTokens(`a ${GH}`, `a ${GH}\nb`), []);
  assert.deepEqual(newTokens(null, `a ${GH}`), ["github"]);
  assert.deepEqual(newTokens(`a ${GH}`, `a ${GH} ${ANT}`), ["anthropic"]);
});

test("mcpHasLiteralSecret: env, headers, secret-looking args and URL queries", () => {
  const base = { name: "s", transport: "stdio" as const, targets: ["claude" as const] };
  assert.equal(mcpHasLiteralSecret({ ...base, command: "x", env: { TOKEN: "${TOKEN}" } }), false);
  assert.equal(mcpHasLiteralSecret({ ...base, command: "x", env: { TOKEN: "abc" } }), true);
  assert.equal(mcpHasLiteralSecret({ ...base, command: "x", args: ["--api-key=abc123"] }), true);
  assert.equal(mcpHasLiteralSecret({ ...base, command: "x", args: ["--api-key=${KEY}", "-y", "pkg"] }), false);
  const http = { name: "h", transport: "http" as const, targets: ["claude" as const] };
  assert.equal(mcpHasLiteralSecret({ ...http, url: "https://x.dev/mcp?api_key=abc" }), true);
  assert.equal(mcpHasLiteralSecret({ ...http, url: "https://x.dev/mcp" }), false);
  assert.equal(mcpHasLiteralSecret({ ...http, url: "https://x.dev/mcp", headers: { Authorization: "Bearer ${T}" } }), false);
});

test("unignoredEnvFiles: root .env files git would pick up", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kitroom-env-"));
  try {
    await put(join(dir, ".env"), "A=1\n");
    await put(join(dir, ".env.local"), "A=1\n");
    await put(join(dir, ".env.example"), "A=\n");
    assert.deepEqual(await unignoredEnvFiles(dir), [], "not a git repository");
    await mkdir(join(dir, ".git", "info"), { recursive: true });
    assert.deepEqual(await unignoredEnvFiles(dir), [".env", ".env.local"]);
    await put(join(dir, ".gitignore"), "node_modules/\n.env\n");
    assert.deepEqual(await unignoredEnvFiles(dir), [".env.local"]);
    await put(join(dir, ".gitignore"), "/.env*\n!.env.local\n");
    assert.deepEqual(await unignoredEnvFiles(dir), [".env.local"]);
    await put(join(dir, ".git", "info", "exclude"), "*.local\n");
    await put(join(dir, ".gitignore"), ".env\n");
    assert.deepEqual(await unignoredEnvFiles(dir), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("preview warns about tokens written into files and unignored .env (project)", async () => {
  const root = await mkdtemp(join(tmpdir(), "kitroom-secret-"));
  try {
    const home = join(root, "home");
    const project = join(home, "work", "app");
    await mkdir(join(project, ".git"), { recursive: true });
    await put(join(project, ".env"), "TOKEN=x\n");
    const ctx: PathContext = { home, project, env: {} };
    await saveAgent(ctx, { name: "rev", description: "Reviews", body: `Call the API with ${GH}.`, targets: ["claude"] });
    await saveMcpServer(ctx, { name: "q", transport: "http", url: "https://x.dev/mcp?token=abc", targets: ["claude"] });
    const set = await preview(ctx, { worker: nodeWorkerRunner, claude: null });
    const tokens = set.warnings.find((w) => w.kind === "hardcoded-tokens");
    assert.ok(tokens && tokens.kind === "hardcoded-tokens");
    assert.deepEqual(
      tokens.files.map((f) => [f.path.slice(project.length + 1).replaceAll("\\", "/"), f.kinds]),
      [[".claude/agents/rev.md", ["github"]]],
    );
    assert.ok(!JSON.stringify(set.warnings).includes(GH), "the value itself is never in a warning");
    assert.deepEqual(set.warnings.find((w) => w.kind === "env-not-ignored"), { kind: "env-not-ignored", files: [".env"] });
    assert.deepEqual(set.warnings.find((w) => w.kind === "project-mcp-secrets"), { kind: "project-mcp-secrets", names: ["q"] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("preview: globally, settings.json env secrets are expected; agent files are not", async () => {
  const root = await mkdtemp(join(tmpdir(), "kitroom-secret-g-"));
  try {
    const home = join(root, "home");
    const ctx: PathContext = { home, project: "", env: {} };
    await saveAgent(ctx, { name: "rev", description: "Reviews", body: `Key ${ANT}`, targets: ["claude"] });
    const set = await preview(ctx, { worker: nodeWorkerRunner, claude: null });
    const tokens = set.warnings.find((w) => w.kind === "hardcoded-tokens");
    assert.ok(tokens && tokens.kind === "hardcoded-tokens");
    assert.deepEqual(tokens.files.map((f) => f.kinds), [["anthropic"]]);
    assert.equal(set.warnings.some((w) => w.kind === "env-not-ignored"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

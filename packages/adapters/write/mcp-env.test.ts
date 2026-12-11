// MCP secrets in one place (#40): ${VAR} references written so both tools read
// them from the environment, checked against real rulesync output.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";
import { MASK, maskManagedMcp } from "@kitroom/model";
import type { PathContext } from "../types";
import { readManagedMcp, writeManagedMcp } from "./config-store";
import { maskCodexConfig, maskMcpJson } from "./display";
import { mcpLoss } from "./lossy";
import { codexForwardedEnv, moveMcpSecretsToEnv, readSecretsEnv, secretsEnvPath, writeSecretsEnv } from "./mcp-env";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, type PipelineRunners } from "./pipeline";

let root: string, ctx: PathContext;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };
// Token-shaped strings are built at run time (no token-looking text in the repository).
const token = (n: number) => `ghp_${String(n).repeat(36).slice(0, 36)}`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-mcp-env-"));
  const project = join(root, "home", "work", "app");
  await mkdir(project, { recursive: true });
  // Project scope: Claude Code's .mcp.json and Codex's config.toml are both files.
  ctx = { home: join(root, "home"), project, env: { KITROOM_HOME: join(root, "forge") } };
});
afterEach(() => rm(root, { recursive: true, force: true }));

const after = (set: Awaited<ReturnType<typeof preview>>, end: string) => set.changes.find((c) => c.path.replaceAll("\\", "/").endsWith(end))?.after ?? "";
const codexServers = (text: string) => (parseToml(text) as { mcp_servers: Record<string, Record<string, unknown>> }).mcp_servers;
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

test("NAME=${NAME} env becomes env_vars for Codex only; Claude keeps the reference", async () => {
  await writeManagedMcp(ctx, [
    {
      name: "gh", transport: "stdio", command: "gh-mcp", targets: ["claude", "codex"],
      env: { GITHUB_TOKEN: "${GITHUB_TOKEN}", RENAMED: "${OTHER}", MODE: "fast" },
      codexExtra: { env_vars: ["LANG"], startup_timeout_sec: 20 },
    },
    { name: "solo", transport: "stdio", command: "solo-mcp", targets: ["claude"], env: { KEY: "${KEY}" } },
    { name: "api", transport: "http", url: "https://y.example/mcp", targets: ["claude", "codex"], headers: { Authorization: "Bearer ${API_TOKEN}", "X-Key": "${API_KEY}" } },
  ]);
  const set = await preview(ctx, runners);

  const codex = codexServers(after(set, ".codex/config.toml"));
  assert.deepEqual(plain(codex.gh), { command: "gh-mcp", env: { RENAMED: "${OTHER}", MODE: "fast" }, env_vars: ["LANG", "GITHUB_TOKEN"], startup_timeout_sec: 20 });
  assert.equal(codex.solo, undefined);
  assert.deepEqual(plain(codex.api), { url: "https://y.example/mcp", bearer_token_env_var: "API_TOKEN", env_http_headers: { "X-Key": "API_KEY" } });

  // Claude Code expands ${VAR} itself: .mcp.json keeps the references as written.
  const claude = JSON.parse(after(set, ".mcp.json")) as { mcpServers: Record<string, { env?: Record<string, string> }> };
  assert.deepEqual(claude.mcpServers.gh!.env, { GITHUB_TOKEN: "${GITHUB_TOKEN}", RENAMED: "${OTHER}", MODE: "fast" });
  assert.deepEqual(claude.mcpServers.solo!.env, { KEY: "${KEY}" });

  // Codex can only forward under the same name: the renamed one is listed.
  const gh = (await readManagedMcp(ctx))!.find((s) => s.name === "gh")!;
  assert.deepEqual(codexForwardedEnv(gh), ["GITHUB_TOKEN"]);
  assert.deepEqual(mcpLoss(gh), [{ kind: "env", name: "RENAMED" }]);

  // Applied once, the next preview has nothing to change.
  await apply(ctx, set, runners);
  assert.ok((await preview(ctx, runners)).changes.every((c) => c.action === "unchanged"));
});

test("no Codex target or no forwarded env: one rulesync run as before", async () => {
  await writeManagedMcp(ctx, [{ name: "plain", transport: "stdio", command: "p", env: { MODE: "x" }, targets: ["claude", "codex"] }]);
  const codex = codexServers(after(await preview(ctx, runners), ".codex/config.toml"));
  assert.deepEqual(plain(codex.plain), { command: "p", env: { MODE: "x" } });
});

test("Codex losses: renamed or mixed env, args and URL with ${VAR}", () => {
  const base = { targets: ["claude", "codex"] as ("claude" | "codex")[] };
  assert.deepEqual(mcpLoss({ ...base, name: "a", transport: "stdio", command: "x", args: ["--token=${T}"], env: { A: "${A}", B: "pre-${B}" } }), [
    { kind: "env", name: "B" },
    { kind: "args" },
  ]);
  assert.deepEqual(mcpLoss({ ...base, name: "b", transport: "http", url: "https://x.example/mcp?key=${K}" }), [{ kind: "url" }]);
  assert.deepEqual(mcpLoss({ ...base, targets: ["claude"], name: "c", transport: "stdio", command: "x", env: { B: "${C}" } }), []);
});

test("move: values go to secrets.env (user-only), references take their place in shapes Codex reads", async () => {
  await writeManagedMcp(ctx, [
    { name: "gh", transport: "stdio", command: "gh-mcp", args: ["--api-key", "abc"], env: { GITHUB_TOKEN: token(1), MODE: "${MODE}" }, targets: ["claude", "codex"] },
    { name: "gh2", transport: "stdio", command: "gh-mcp", env: { GITHUB_TOKEN: token(1) }, targets: ["claude", "codex"] },
    { name: "work", transport: "stdio", command: "gh-mcp", env: { GITHUB_TOKEN: token(2) }, targets: ["claude", "codex"] },
    { name: "api", transport: "http", url: "https://y.example/mcp", headers: { Authorization: "Bearer it's-secret", "X-Team": "core" }, targets: ["claude", "codex"] },
  ]);

  const r1 = await moveMcpSecretsToEnv(ctx, "gh");
  assert.deepEqual(r1.moved, [{ field: "env.GITHUB_TOKEN", variable: "GITHUB_TOKEN", reused: false }]);
  assert.deepEqual(r1.left, ["args"]);
  assert.equal(r1.file, secretsEnvPath(ctx));
  assert.match(r1.loadLine, /^\[ -f '.*secrets\.env' \] && \. '.*secrets\.env'$/);
  // Same value: the same variable. Another value under that name: the server's name in front.
  assert.deepEqual((await moveMcpSecretsToEnv(ctx, "gh2")).moved, [{ field: "env.GITHUB_TOKEN", variable: "GITHUB_TOKEN", reused: true }]);
  assert.deepEqual((await moveMcpSecretsToEnv(ctx, "work")).moved, [{ field: "env.GITHUB_TOKEN", variable: "WORK_GITHUB_TOKEN", reused: false }]);
  assert.deepEqual((await moveMcpSecretsToEnv(ctx, "api")).moved, [
    { field: "headers.Authorization", variable: "API_TOKEN", reused: false },
    { field: "headers.X-Team", variable: "API_X_TEAM", reused: false },
  ]);
  assert.deepEqual((await moveMcpSecretsToEnv(ctx, "api")).moved, []);

  const list = (await readManagedMcp(ctx))!;
  const by = (n: string) => list.find((s) => s.name === n)!;
  assert.deepEqual(by("gh").env, { GITHUB_TOKEN: "${GITHUB_TOKEN}", MODE: "${MODE}" });
  assert.deepEqual(by("gh").args, ["--api-key", "abc"]);
  assert.deepEqual(by("work").env, { GITHUB_TOKEN: "${WORK_GITHUB_TOKEN}" });
  assert.deepEqual(by("api").headers, { Authorization: "Bearer ${API_TOKEN}", "X-Team": "${API_X_TEAM}" });

  const { values } = await readSecretsEnv(ctx);
  assert.deepEqual(Object.fromEntries(values), { API_TOKEN: "it's-secret", API_X_TEAM: "core", GITHUB_TOKEN: token(1), WORK_GITHUB_TOKEN: token(2) });
  if (process.platform !== "win32") assert.equal((await stat(secretsEnvPath(ctx))).mode & 0o777, 0o600);
  assert.match(await readFile(secretsEnvPath(ctx), "utf8"), /^export API_TOKEN='it'\\''s-secret'$/m);

  // References are not secrets: shown as written, the rest stays hidden.
  assert.deepEqual(maskManagedMcp(by("api")).headers, { Authorization: "Bearer ${API_TOKEN}", "X-Team": "${API_X_TEAM}" });
  assert.deepEqual(maskManagedMcp({ ...by("gh"), env: { A: "${A}", B: "x" } }).env, { A: "${A}", B: MASK });

  // Every value now reaches Codex from the environment; no token in either file.
  const set = await preview(ctx, runners);
  const toml = after(set, ".codex/config.toml");
  const codex = codexServers(toml);
  assert.deepEqual(codex.gh!.env_vars, ["GITHUB_TOKEN", "MODE"]);
  assert.deepEqual(plain(codex.work!.env), { GITHUB_TOKEN: "${WORK_GITHUB_TOKEN}" });
  assert.equal(codex.api!.bearer_token_env_var, "API_TOKEN");
  assert.deepEqual(plain(codex.api!.env_http_headers), { "X-Team": "API_X_TEAM" });
  assert.ok(!toml.includes("ghp_") && !after(set, ".mcp.json").includes("ghp_"));
  // The preview shows references as written.
  assert.match(maskMcpJson(after(set, ".mcp.json"))!, /"GITHUB_TOKEN": "\$\{GITHUB_TOKEN\}"/);
  assert.match(maskCodexConfig(toml)!, /WORK_GITHUB_TOKEN/);
});

test("secrets.env: lines Kitroom did not write are kept; odd values survive a round trip", async () => {
  const path = secretsEnvPath(ctx);
  await mkdir(join(root, "forge"), { recursive: true });
  await writeFile(path, "# mine\nexport EDITOR=vim\nexport A='x'\n");
  const { values, other } = await readSecretsEnv(ctx);
  assert.deepEqual(Object.fromEntries(values), { A: "x" });
  values.set("B", "a 'b' $HOME `c` \\ d\ne");
  await writeSecretsEnv(ctx, values, other);
  const again = await readSecretsEnv(ctx);
  assert.equal(again.values.get("B"), "a 'b' $HOME `c` \\ d\ne");
  assert.deepEqual(again.other, ["# mine", "export EDITOR=vim"]);
});

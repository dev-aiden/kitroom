// Installed plugins and marketplaces, read-only. Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PathContext } from "../types";
import { readClaudePlugins, splitPluginId } from "./plugins";

let root: string, home: string, ctx: PathContext, plugins: string;

async function put(path: string, content: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content));
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-plugins-"));
  home = join(root, "home");
  ctx = { home, project: "", env: {} };
  plugins = join(home, ".claude", "plugins");
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("splitPluginId uses the last @", () => {
  assert.deepEqual(splitPluginId("deploy-tools@acme"), { name: "deploy-tools", marketplace: "acme" });
  assert.deepEqual(splitPluginId("@scope/x@m"), { name: "@scope/x", marketplace: "m" });
  assert.deepEqual(splitPluginId("plain"), { name: "plain", marketplace: "" });
});

test("nothing installed: empty report", async () => {
  const r = await readClaudePlugins(ctx);
  assert.deepEqual([r.plugins, r.marketplaces], [[], []]);
});

test("lists plugins with what they bring, enabled state and marketplaces", async () => {
  const dir = join(plugins, "cache", "acme", "deploy-tools", "1.2.0");
  await put(join(plugins, "installed_plugins.json"), {
    version: 2,
    plugins: {
      "deploy-tools@acme": [{ scope: "user", installPath: dir, version: "1.2.0", installedAt: "2026-12-01" }],
      "gone@acme": [{ scope: "project", installPath: join(plugins, "cache", "acme", "gone", "1"), projectPath: "/work/app" }],
      "elsewhere@local": [{ scope: "user", installPath: join(root, "outside") }],
      "broken@acme": "not an install",
    },
  });
  await put(join(root, "outside", "agents", "x.md"), "x");
  await put(join(dir, ".claude-plugin", "plugin.json"), {
    name: "deploy-tools",
    description: "Ship it",
    agents: ["./extra-agents/"],
    hooks: { hooks: { Stop: [] } },
    mcpServers: { inline: { command: "secret-cmd", env: { TOKEN: "v" } } },
    commands: { about: { content: "hi" } },
  });
  await put(join(dir, "skills", "release", "SKILL.md"), "---\nname: release\n---\n");
  await put(join(dir, "skills", "notes", "README.md"), "not a skill");
  await put(join(dir, "agents", "ignored.md"), "replaced by extra-agents");
  await put(join(dir, "extra-agents", "reviewer.md"), "x");
  await put(join(dir, "hooks", "hooks.json"), { hooks: { PreToolUse: [] } });
  await put(join(dir, ".mcp.json"), { mcpServers: { db: { command: "db" } } });
  await put(join(dir, "output-styles", "terse.md"), "x");
  await put(join(home, ".claude", "settings.json"), { enabledPlugins: { "deploy-tools@acme": true, "gone@acme": false } });
  await put(join(plugins, "known_marketplaces.json"), {
    acme: { source: { source: "github", repo: "acme/plugins" }, installLocation: join(plugins, "marketplaces", "acme"), lastUpdated: "2026-12-10", autoUpdate: true },
    priv: { source: { source: "git", url: "https://user:SECRET@git.example.com/p.git?x=1" } },
    away: { source: { source: "git", url: "https://x.example/m.git" }, installLocation: join(root, "outside") },
  });
  // The catalog of a marketplace Claude Code keeps under the plugins root; one outside it is not opened.
  await put(join(plugins, "marketplaces", "acme", ".claude-plugin", "marketplace.json"), {
    name: "acme",
    plugins: [{ name: "lint", description: "Lints", source: "./lint" }, { name: "deploy-tools", source: "./d" }, { nope: 1 }],
  });
  await put(join(root, "outside", ".claude-plugin", "marketplace.json"), { plugins: [{ name: "hidden" }] });

  const r = await readClaudePlugins(ctx);
  assert.deepEqual(r.plugins.map((p) => p.id), ["deploy-tools@acme", "elsewhere@local", "gone@acme"]);
  const [deploy, elsewhere, gone] = r.plugins;
  assert.equal(deploy!.description, "Ship it");
  assert.equal(deploy!.version, "1.2.0");
  assert.deepEqual(deploy!.enabled, { value: true, from: "user" });
  assert.deepEqual(deploy!.components, {
    skills: ["release"],
    commands: ["about"],
    agents: ["reviewer"],
    hooks: ["PreToolUse", "Stop"],
    mcpServers: ["db", "inline"],
    outputStyles: ["terse"],
  });
  assert.equal(elsewhere!.problem, "outside", "folders outside the plugins root are not opened");
  assert.equal(elsewhere!.components, null);
  assert.equal(gone!.problem, "missing");
  assert.deepEqual(gone!.installs, [{ scope: "project", installPath: join(plugins, "cache", "acme", "gone", "1"), projectPath: "/work/app" }]);
  assert.doesNotMatch(JSON.stringify(r), /secret-cmd|SECRET|TOKEN/);

  assert.deepEqual(r.marketplaces, [
    {
      name: "acme",
      source: "acme/plugins",
      lastUpdated: "2026-12-10",
      autoUpdate: true,
      installed: 2,
      available: [{ name: "deploy-tools" }, { name: "lint", description: "Lints" }],
    },
    { name: "away", source: "https://x.example/m.git", installed: 0, available: [] },
    { name: "priv", source: "https://git.example.com/p.git", installed: 0, available: [] },
  ]);
});

test("project and local settings win over user settings; the plugins root can move", async () => {
  ctx = { home, project: join(home, "work", "app"), env: { CLAUDE_CODE_PLUGIN_CACHE_DIR: join(root, "cache-root") } };
  const dir = join(root, "cache-root", "cache", "m", "p", "1");
  await put(join(root, "cache-root", "installed_plugins.json"), { plugins: { "p@m": [{ scope: "user", installPath: dir }] } });
  await put(join(dir, "commands", "go.md"), "x");
  await put(join(home, ".claude", "settings.json"), { enabledPlugins: { "p@m": true } });
  await put(join(ctx.project, ".claude", "settings.json"), { enabledPlugins: { "p@m": false } });
  let r = await readClaudePlugins(ctx);
  assert.deepEqual(r.plugins[0]!.enabled, { value: false, from: "project" });
  assert.deepEqual(r.plugins[0]!.components?.commands, ["go"]);
  await put(join(ctx.project, ".claude", "settings.local.json"), { enabledPlugins: { "p@m": true } });
  r = await readClaudePlugins(ctx);
  assert.deepEqual(r.plugins[0]!.enabled, { value: true, from: "local" });
});

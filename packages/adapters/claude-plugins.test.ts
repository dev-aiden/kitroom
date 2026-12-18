import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { parseMarketplaceList, parsePluginList, pluginComponents, readPlugins } from "./claude-plugins";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "kitroom-plugins-"));
});
afterEach(() => rm(home, { recursive: true, force: true }));

async function put(path: string, text: string) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, text);
}

test("plugin list JSON: fields, the --available shape, text before the JSON", () => {
  const entry = {
    id: "formatter@team-tools",
    version: "1.2.0",
    scope: "project",
    enabled: true,
    installPath: "/x",
    projectPath: "/p",
    mcpServers: { api: { command: "node", env: { TOKEN: "value-not-kept" } } },
    errors: ["bad\u0007thing"],
  };
  const list = parsePluginList(`note: refreshed\n${JSON.stringify([entry, { version: "1" }])}`);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].mcpServerNames, ["api"]);
  assert.equal(list[0].errors[0], "bad thing");
  assert.ok(!JSON.stringify(list).includes("value-not-kept"));
  assert.equal(parsePluginList(JSON.stringify({ installed: [entry], available: [] })).length, 1);
  assert.throws(() => parsePluginList("No plugins installed."));
});

test("marketplace list JSON: location by source, credentials removed from URLs", () => {
  const user = "someone";
  const out = parseMarketplaceList(
    JSON.stringify([
      { name: "zeta", source: "git", url: `https://${user}:pw@git.example.com/m.git`, ref: "v1" },
      { name: "alpha", source: "github", repo: "acme/plugins" },
      { name: "local", source: "directory", path: "/home/me/market" },
      { name: "hosted", source: "claudeai", marketplaceId: "x" },
    ]),
  );
  assert.deepEqual(out.map((m) => m.name), ["alpha", "hosted", "local", "zeta"]);
  assert.equal(out[0].location, "acme/plugins");
  assert.equal(out[1].location, undefined);
  assert.equal(out[3].location, "https://git.example.com/m.git");
  assert.equal(out[3].ref, "v1");
});

test("components from the standard layout", async () => {
  const root = join(home, "p");
  await put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "deploy-tools", displayName: "Deploy", description: "Ships things" }));
  await put(join(root, "skills", "deploy", "SKILL.md"), "---\nname: deploy\n---\n");
  await put(join(root, "skills", "notes.txt"), "x");
  await put(join(root, "agents", "reviewer.md"), "x");
  await put(join(root, "agents", "ops", "pager.md"), "x");
  await put(join(root, "commands", "status.md"), "x");
  await put(join(root, "hooks", "hooks.json"), JSON.stringify({ hooks: { PreToolUse: [], PostToolUse: [] } }));
  await put(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { "deploy-api": { command: "node" } } }));
  await put(join(root, ".lsp.json"), JSON.stringify({ go: { command: "gopls" } }));
  await put(join(root, "output-styles", "terse.md"), "x");
  const r = await pluginComponents(root);
  assert.equal(r.name, "deploy-tools");
  assert.equal(r.displayName, "Deploy");
  assert.deepEqual(r.components, {
    skills: ["deploy"],
    agents: ["ops:pager", "reviewer"],
    commands: ["status"],
    hooks: ["PostToolUse", "PreToolUse"],
    mcpServers: ["deploy-api"],
    lspServers: ["go"],
    outputStyles: ["terse"],
    truncated: undefined,
  });
});

test("components from manifest paths; paths outside the plugin are not followed", async () => {
  const root = join(home, "p");
  await put(join(root, "extra", "lint", "SKILL.md"), "x");
  await put(join(root, "skills", "base", "SKILL.md"), "x");
  await put(join(root, "custom", "a.md"), "x");
  await put(join(root, "agents", "ignored.md"), "x");
  await put(join(root, "config", "hooks.json"), JSON.stringify({ hooks: { Stop: [] } }));
  await put(join(root, "mcp", "servers.json"), JSON.stringify({ db: {} }));
  await put(join(home, "outside", "evil", "SKILL.md"), "x");
  await symlink(join(home, "outside"), join(root, "link"));
  await put(
    join(root, ".claude-plugin", "plugin.json"),
    JSON.stringify({
      name: "x",
      skills: ["./extra/", "../outside/", "./link/"],
      agents: ["./custom/a.md"],
      commands: { about: { content: "hi" } },
      hooks: ["./config/hooks.json", { SessionStart: [] }],
      mcpServers: ["./mcp/servers.json", { inline: {} }, "./bundle.mcpb"],
    }),
  );
  const c = (await pluginComponents(root)).components;
  assert.deepEqual(c.skills, ["base", "lint"]);
  assert.deepEqual(c.agents, ["a"], "a manifest agents list replaces agents/");
  assert.deepEqual(c.commands, ["about"]);
  assert.deepEqual(c.hooks, ["SessionStart", "Stop"]);
  assert.deepEqual(c.mcpServers, ["bundle.mcpb", "db", "inline"]);
});

test("a root SKILL.md plugin, a missing directory", async () => {
  const root = join(home, "single");
  await put(join(root, "SKILL.md"), "x");
  assert.deepEqual((await pluginComponents(root)).components.skills, ["single"]);
  assert.equal((await pluginComponents(join(home, "nope"))).components.unreadable, true);
});

test("readPlugins: CLI output joined with the scan; a failing marketplace list is reported", async () => {
  const root = join(home, "cache", "m", "fmt", "1.0.0");
  await put(join(root, "skills", "format", "SKILL.md"), "x");
  const calls: string[][] = [];
  const report = await readPlugins(async (args) => {
    calls.push(args);
    if (args[1] === "list")
      return JSON.stringify([
        { id: "fmt@m", version: "1.0.0", scope: "user", enabled: false, installPath: root, mcpServers: { remote: {} } },
        { id: "synced-one@synced", version: "unknown", scope: "synced", enabled: true, installPath: join(home, "gone"), requiredByOrganization: true },
      ]);
    throw new Error("marketplace list failed");
  });
  assert.deepEqual(calls, [
    ["plugin", "list", "--json"],
    ["plugin", "marketplace", "list", "--json"],
  ]);
  assert.equal(report.marketplaceError, "marketplace list failed");
  const [fmt, synced] = report.plugins;
  assert.equal(fmt.name, "fmt");
  assert.equal(fmt.marketplace, "m");
  assert.equal(fmt.origin, "marketplace");
  assert.equal(fmt.enabled, false);
  assert.deepEqual(fmt.components.skills, ["format"]);
  assert.deepEqual(fmt.components.mcpServers, ["remote"]);
  assert.equal(synced.origin, "synced");
  assert.equal(synced.requiredByOrganization, true);
  assert.equal(synced.components.unreadable, true);
});

test("available plugins: ids from pluginId or name@marketplace", async () => {
  const { parseAvailablePlugins } = await import("./claude-plugins");
  const out = parseAvailablePlugins(
    JSON.stringify({
      installed: [],
      available: [
        { pluginId: "zeta@team", description: "Z", installCount: 3 },
        { name: "alpha", marketplaceName: "team", version: "2.0.0" },
        { description: "no id" },
      ],
    }),
  );
  assert.deepEqual(out, [
    { id: "alpha@team", description: undefined, version: "2.0.0", installCount: undefined },
    { id: "zeta@team", description: "Z", version: undefined, installCount: 3 },
  ]);
  assert.deepEqual(parseAvailablePlugins("[]"), []);
});

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { CLAUDE_RELOAD, RELOAD_ORDER } from "@kitroom/model";
import type { Change } from "./pipeline";
import { sessionReloadKinds } from "./session-reload";

const home = join("/", "h");
const project = join("/", "p");
const ctx = { home, project, env: {} };

const change = (path: string, before: string | null, after: string | null, action: Change["action"] = "modify"): Change => ({
  path,
  action,
  before,
  after,
  beforeHash: null,
  unmanagedOverwrite: false,
  merged: false,
});

test("session reload: kinds come from the paths an apply changes", () => {
  const kinds = sessionReloadKinds(
    ctx,
    [
      change(join(home, ".claude", "agents", "a.md"), null, "x", "create"),
      change(join(home, ".claude", "skills", "s", "SKILL.md"), "a", "b"),
      change(join(home, ".claude", "CLAUDE.md"), "a", "b"),
      change(join(project, ".mcp.json"), "{}", '{"mcpServers":{}}'),
      change(join(home, ".claude", "output-styles", "o.md"), "a", "a", "unchanged"),
      change(join(home, ".codex", "AGENTS.md"), "a", "b"),
    ],
    [],
  );
  assert.deepEqual(kinds, ["projectMcp", "rules", "skills", "agents"]);
});

test("session reload: model or effortLevel in settings.json needs /model or a new session", () => {
  const settings = join(home, ".claude", "settings.json");
  assert.deepEqual(sessionReloadKinds(ctx, [change(settings, '{"model":"a","env":{}}', '{"model":"a","env":{"X":"1"}}')], []), ["settings"]);
  assert.deepEqual(sessionReloadKinds(ctx, [change(settings, '{"model":"a"}', '{"model":"b"}')], []), ["startOnlySettings", "settings"]);
  assert.deepEqual(sessionReloadKinds(ctx, [change(settings, null, '{"effortLevel":"high"}', "create")], []), ["startOnlySettings", "settings"]);
});

test("session reload: Claude MCP commands count as global MCP, whose reload the docs leave open", () => {
  const cmd = { tool: "claude" as const, name: "web", action: "add" as const, before: null, after: { type: "stdio" as const, command: "x" }, unmanaged: false };
  assert.deepEqual(sessionReloadKinds(ctx, [], [cmd]), ["userMcp"]);
  assert.deepEqual(sessionReloadKinds(ctx, [], [{ ...cmd, action: "unchanged" }]), []);
  assert.equal(CLAUDE_RELOAD.userMcp.how, "unknown");
  assert.equal(new Set(RELOAD_ORDER).size, Object.keys(CLAUDE_RELOAD).length);
});

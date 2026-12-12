// Reload advice (#13): which kind each applied file is, and what a running session needs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { reloadAdvice } from "@kitroom/model";
import { reloadKindOf } from "./reload-kinds";

const home = join("/", "h");
const app = join(home, "app");
const g = { home, project: "", env: {} };
const p = { home, project: app, env: {} };

test("files are sorted into kinds per tool and scope", () => {
  assert.deepEqual(reloadKindOf(g, join(home, ".claude/settings.json")), { tool: "claude", kind: "settings" });
  assert.deepEqual(reloadKindOf(g, join(home, ".claude/skills/x/SKILL.md")), { tool: "claude", kind: "skills" });
  assert.deepEqual(reloadKindOf(g, join(home, ".claude/output-styles/a.md")), { tool: "claude", kind: "outputStyles" });
  assert.deepEqual(reloadKindOf(g, join(home, ".codex/config.toml")), { tool: "codex", kind: "codexConfig" });
  assert.deepEqual(reloadKindOf(g, join(home, ".codex/rules/kitroom.rules")), { tool: "codex", kind: "codexRules" });
  assert.deepEqual(reloadKindOf(g, join(home, ".agents/skills/x/SKILL.md")), { tool: "codex", kind: "skills" });
  assert.deepEqual(reloadKindOf(p, join(app, ".mcp.json")), { tool: "claude", kind: "mcp" });
  assert.deepEqual(reloadKindOf(p, join(app, "AGENTS.md")), { tool: "codex", kind: "rules" });
  assert.equal(reloadKindOf(g, join("/", "elsewhere", "file")), null);
});

test("advice only for tools with an open session, once per kind; Claude follows its docs, Codex stays unknown", () => {
  const changes = [
    { tool: "claude", kind: "agents" },
    { tool: "claude", kind: "agents" },
    { tool: "claude", kind: "skills" },
    { tool: "claude", kind: "outputStyles" },
    { tool: "claude", kind: "mcp" },
    { tool: "codex", kind: "agents" },
  ] as const;
  assert.deepEqual(reloadAdvice([...changes], ["claude"]), [
    { tool: "claude", kind: "agents", how: "live" },
    { tool: "claude", kind: "skills", how: "reloadSkills" },
    { tool: "claude", kind: "outputStyles", how: "restart" },
    { tool: "claude", kind: "mcp", how: "unknown" },
  ]);
  assert.deepEqual(reloadAdvice([...changes], ["codex"]), [{ tool: "codex", kind: "agents", how: "unknown" }]);
  assert.deepEqual(reloadAdvice([...changes], []), []);
});

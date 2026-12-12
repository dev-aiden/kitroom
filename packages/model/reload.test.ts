import { test } from "node:test";
import assert from "node:assert/strict";
import { reloadAdvice, reloadHow } from "./reload";

test("only tools with an open session get advice, once per kind", () => {
  const advice = reloadAdvice(
    [
      { tool: "claude", kind: "skills" },
      { tool: "claude", kind: "skills" },
      { tool: "claude", kind: "outputStyles" },
      { tool: "codex", kind: "agents" },
    ],
    ["claude"],
  );
  assert.deepEqual(advice, [
    { tool: "claude", kind: "skills", how: "reloadSkills" },
    { tool: "claude", kind: "outputStyles", how: "restart" },
  ]);
});

test("undocumented behaviour stays unknown", () => {
  assert.equal(reloadHow("claude", "rules"), "unknown");
  assert.equal(reloadHow("claude", "mcp"), "unknown");
  assert.equal(reloadHow("codex", "agents"), "unknown");
  assert.equal(reloadHow("claude", "settings"), "live");
});

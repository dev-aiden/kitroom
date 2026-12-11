// The comparison table (packages/model/support.ts) must agree with the locations
// the adapters read, and with what Kitroom writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SUPPORT, SUPPORT_TOOLS } from "@kitroom/model/support";
import { WRITABLE_AGENT_TOOLS } from "@kitroom/model";
import { TOOLS } from "./scan";

const ctx = { home: "/h", project: "/h/work/app", env: {} };

test("support table matches the locations each adapter reads", () => {
  for (const tool of TOOLS) {
    const candidates = tool.candidates(ctx);
    const reads = (kind: string) =>
      candidates.some((c) => c.kind === kind) ||
      // Claude Code keeps hooks in settings.json.
      (kind === "hooks" && candidates.some((c) => c.kind === "settings" && c.note?.includes("hooks")));
    for (const kind of ["rules", "agents", "skills", "commands", "mcp", "hooks"] as const) {
      const cell = SUPPORT[kind][tool.id];
      const listed = cell.level === "yes" || cell.level === "partial";
      assert.equal(listed, reads(kind), `${tool.id} ${kind}: table says ${cell.level}`);
      if (listed && cell.kitroom === null) assert.fail(`${tool.id} ${kind}: Kitroom at least shows it on the Overview`);
    }
  }
});

test("support table matches what Kitroom writes", () => {
  for (const tool of SUPPORT_TOOLS) {
    for (const kind of ["rules", "agents", "skills", "mcp"] as const) {
      assert.equal(SUPPORT[kind][tool].kitroom === "write", WRITABLE_AGENT_TOOLS.includes(tool), `${tool} ${kind}`);
    }
    for (const kind of ["hooks", "permissions"] as const) {
      // Codex: hooks.json (codex-hooks.ts) and command rules in kitroom.rules (codex-rules.ts).
      assert.equal(SUPPORT[kind][tool].kitroom === "write", tool === "claude" || tool === "codex", `${tool} ${kind}`);
    }
    for (const kind of ["outputStyles", "keybindings"] as const) {
      assert.equal(SUPPORT[kind][tool].kitroom === "write", tool === "claude", `${tool} ${kind}`);
    }
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { permissionConflicts, permissionCovers } from "./permission-check";

test("permissionCovers: tool-wide, exact and Bash prefix rules", () => {
  assert.ok(permissionCovers("Bash", "Bash(git push:*)"));
  assert.ok(permissionCovers("Bash(*)", "Bash(rm -rf /)"));
  assert.ok(permissionCovers("Read(./.env)", "Read(./.env)"));
  assert.ok(permissionCovers("Bash(git:*)", "Bash(git push:*)"));
  assert.ok(permissionCovers("Bash(git:*)", "Bash(git)"));
  assert.ok(permissionCovers("Bash(git *)", "Bash(git push *)"));
  assert.ok(permissionCovers("Bash(git:*)", "Bash(git push origin main)"));
  assert.ok(!permissionCovers("Bash(git *)", "Bash(git)"));
  assert.ok(!permissionCovers("Bash(git:*)", "Bash(gitk)"));
  assert.ok(!permissionCovers("Bash(git push:*)", "Bash(git:*)"));
  assert.ok(!permissionCovers("Bash(git push:*)", "Bash"));
  assert.ok(!permissionCovers("Bash(npm run *:*)", "Bash(npm run test)"));
  // Globs are not compared.
  assert.ok(!permissionCovers("Read(./**)", "Read(./.env)"));
  assert.ok(!permissionCovers("Read", "Edit(./.env)"));
});

test("permissionCovers: MCP server rules cover the server's tools only", () => {
  assert.ok(permissionCovers("mcp__github", "mcp__github__create_issue"));
  assert.ok(permissionCovers("mcp__github__*", "mcp__github__create_issue"));
  assert.ok(!permissionCovers("mcp__github", "mcp__github2__x"));
  assert.ok(!permissionCovers("mcp__github__create_issue", "mcp__github"));
});

test("permissionConflicts: deny beats ask beats allow; same-list overlaps", () => {
  const found = permissionConflicts({
    allow: ["Bash(npm test:*)", "Bash(git push:*)", "Read", "Read(./src/a.ts)"],
    ask: ["Bash(git:*)", "Bash(git push:*)"],
    deny: ["Bash(git push --force:*)", "Read(./.env)"],
  });
  assert.deepEqual(found, [
    { action: "allow", rule: "Bash(git push:*)", kind: "shadowed", by: { action: "ask", rule: "Bash(git:*)" } },
    { action: "allow", rule: "Read(./src/a.ts)", kind: "redundant", by: { action: "allow", rule: "Read" } },
    { action: "ask", rule: "Bash(git push:*)", kind: "redundant", by: { action: "ask", rule: "Bash(git:*)" } },
  ]);
});

test("permissionConflicts: a rule in two lists is used only in the earlier one", () => {
  const found = permissionConflicts({ allow: ["WebFetch"], ask: [], deny: ["WebFetch"] });
  assert.deepEqual(found, [{ action: "allow", rule: "WebFetch", kind: "shadowed", by: { action: "deny", rule: "WebFetch" } }]);
});

test("permissionConflicts: two rules that cover each other report only the later one", () => {
  const found = permissionConflicts({ allow: ["Bash", "Bash(*)"], ask: [], deny: [] });
  assert.deepEqual(found, [{ action: "allow", rule: "Bash(*)", kind: "redundant", by: { action: "allow", rule: "Bash" } }]);
});

test("permissionConflicts: narrower deny inside a broad allow is fine", () => {
  assert.deepEqual(permissionConflicts({ allow: ["Bash(git:*)"], ask: ["Bash(git push:*)"], deny: ["Bash(git push --force:*)"] }), []);
});

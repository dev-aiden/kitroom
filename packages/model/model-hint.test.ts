import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadGallery } from "./gallery";
import { isReadOnlyAgent, suggestAgentModel } from "./model-hint";

test("read-only means an explicit list of reading tools only", () => {
  assert.equal(isReadOnlyAgent(undefined), false);
  assert.equal(isReadOnlyAgent([]), false, "no list = every tool");
  assert.equal(isReadOnlyAgent(["Read", "Grep", "Glob"]), true);
  assert.equal(isReadOnlyAgent(["Read", "Bash"]), false);
  assert.equal(isReadOnlyAgent(["Read", "Edit"]), false);
});

test("suggests haiku for light read-only lookups and opus for read-only audits", () => {
  const tools = ["Read", "Grep", "Glob"];
  assert.deepEqual(suggestAgentModel({ name: "file-finder", description: "Finds files", tools }), { model: "haiku", reason: "lightLookup" });
  assert.deepEqual(suggestAgentModel({ name: "x", description: "코드 검색과 요약", tools }), { model: "haiku", reason: "lightLookup" });
  assert.deepEqual(suggestAgentModel({ name: "sec", description: "Audits code for vulnerabilities", tools }), { model: "opus", reason: "deepReadOnly" });
  // deep wins over light when both match
  assert.equal(suggestAgentModel({ name: "x", description: "Searches for security holes", tools })?.model, "opus");
});

test("no suggestion without a clear case", () => {
  assert.equal(suggestAgentModel({ name: "searcher", description: "Searches code" }), null, "all tools");
  assert.equal(suggestAgentModel({ name: "searcher", description: "Searches code", tools: ["Read", "Bash"] }), null, "can run commands");
  assert.equal(suggestAgentModel({ name: "helper", description: "Helps with tasks", tools: ["Read"] }), null, "no keyword");
});

test("shipped agent templates agree with the suggestion", () => {
  const dir = join(import.meta.dirname, "../../gallery/agents");
  const files = Object.fromEntries(readdirSync(dir).map((f) => [`gallery/agents/${f}`, readFileSync(join(dir, f), "utf8")]));
  for (const t of loadGallery(files)) {
    if (t.kind !== "agent") continue;
    const hint = suggestAgentModel(t.agent);
    assert.equal(t.agent.model, hint?.model, `${t.id}: template model should match the editor's suggestion`);
  }
});

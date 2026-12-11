import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { PathContext } from "./types";
import { claudeProjectFolder, mcpServerOf, readUsage } from "./usage";

let home: string;
let ctx: PathContext;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "kitroom-usage-"));
  ctx = { home, project: join(home, "work", "app"), env: {} };
});
afterEach(() => rm(home, { recursive: true, force: true }));

const line = (v: unknown) => JSON.stringify(v);
const toolUse = (name: string, input: unknown, timestamp: string) =>
  line({ type: "assistant", timestamp, message: { content: [{ type: "text", text: "secret words" }, { type: "tool_use", name, input }] } });

async function file(path: string, lines: string[], ageDays = 0) {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, lines.join("\n") + "\n");
  const t = new Date(Date.now() - ageDays * 86_400_000);
  await utimes(path, t, t);
}

test("names", () => {
  assert.equal(mcpServerOf("mcp__github__create_issue"), "github");
  assert.equal(mcpServerOf("mcp__plugin_x_y__do"), "plugin_x_y");
  assert.equal(mcpServerOf("Bash"), null);
  assert.equal(claudeProjectFolder("/Users/me/my.app"), "-Users-me-my-app");
});

test("counts MCP servers and skills from Claude Code and Codex logs, without their text", async () => {
  const claude = join(home, ".claude", "projects");
  const here = join(claude, claudeProjectFolder(ctx.project));
  await file(join(here, "s1.jsonl"), [
    line({ type: "user", message: { content: "please use github" } }),
    toolUse("mcp__github__create_issue", { title: "private title" }, "2026-12-01T10:00:00Z"),
    toolUse("mcp__github__list_issues", {}, "2026-12-03T10:00:00Z"),
    toolUse("Skill", { skill: "pdf" }, "2026-12-02T10:00:00Z"),
    toolUse("Bash", { command: "ls" }, "2026-12-02T10:00:00Z"),
    "not json",
  ]);
  await file(join(here, "s1", "subagents", "a.jsonl"), [toolUse("Skill", { command: "/pdf" }, "2026-12-04T10:00:00Z")]);
  await file(join(claude, "-elsewhere", "s2.jsonl"), [toolUse("mcp__linear__get", {}, "2026-12-05T10:00:00Z")]);
  await file(join(claude, "-elsewhere", "old.jsonl"), [toolUse("mcp__old__get", {}, "2026-01-01T10:00:00Z")], 90);
  await file(join(claude, "-elsewhere", "broken.jsonl"), ["{oops", "tool_use but not json"]);

  const sessions = join(home, ".codex", "sessions", "2026", "12", "05");
  await file(join(sessions, "rollout-a.jsonl"), [
    line({ type: "session_meta", payload: { cwd: ctx.project } }),
    line({ type: "response_item", timestamp: "2026-12-05T01:00:00Z", payload: { type: "function_call", name: "mcp__github__get", arguments: "{}" } }),
    line({ type: "event_msg", timestamp: "2026-12-05T01:00:01Z", payload: { type: "mcp_tool_call_end", invocation: { server: "github", tool: "get", arguments: { q: "x" } } } }),
  ]);
  await file(join(sessions, "rollout-b.jsonl"), [
    line({ type: "session_meta", payload: { cwd: "/somewhere/else" } }),
    line({ type: "response_item", timestamp: "2026-12-06T01:00:00Z", payload: { type: "function_call", name: "mcp__docs__search", arguments: "{}" } }),
  ]);

  const all = await readUsage(ctx, "global");
  const [c, x] = all.tools;
  assert.equal(c!.tool, "claude");
  assert.deepEqual(c!.mcp, [
    { name: "github", count: 2, last: "2026-12-03T10:00:00Z" },
    { name: "linear", count: 1, last: "2026-12-05T10:00:00Z" },
  ]);
  assert.deepEqual(c!.skills, [{ name: "pdf", count: 2, last: "2026-12-04T10:00:00Z" }]);
  assert.equal(c!.files, 4);
  assert.equal(c!.unreadable, 1);
  // One Codex call shows as both a function call and an event: counted once.
  assert.deepEqual(x!.mcp, [
    { name: "docs", count: 1, last: "2026-12-06T01:00:00Z" },
    { name: "github", count: 1, last: "2026-12-05T01:00:01Z" },
  ]);
  assert.equal(x!.skills, null);
  assert.ok(!JSON.stringify(all).includes("private title") && !JSON.stringify(all).includes("secret words"));

  const project = await readUsage(ctx, "project");
  assert.deepEqual(project.tools[0]!.mcp.map((e) => e.name), ["github"]);
  assert.deepEqual(project.tools[1]!.mcp.map((e) => e.name), ["github"]);
  assert.equal(project.tools[1]!.files, 1);

  assert.deepEqual((await readUsage({ ...ctx, home: join(home, "none") }, "global")).tools.map((t) => t.files), [0, 0]);
  await assert.rejects(readUsage({ ...ctx, project: "" }, "project"));
});

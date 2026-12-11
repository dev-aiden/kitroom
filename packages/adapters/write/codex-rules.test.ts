// Codex exec policy rules written to kitroom.rules (codex-rules.ts, #49). Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PathContext } from "../types";
import { cleanRules, parseKitroomRules, readCodexRules, renderCodexRules, rulesFromClaude, saveCodexRules, startCodexRules, unmanageCodexRules } from "./codex-rules";
import { detectDrift } from "./drift";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, undo, type PipelineRunners } from "./pipeline";

let root: string, home: string, ctx: PathContext, file: string;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-codex-rules-"));
  home = join(root, "home");
  ctx = { home, project: "", env: { KITROOM_HOME: join(root, "forge") } };
  file = join(home, ".codex/rules/kitroom.rules");
});

afterEach(() => rm(root, { recursive: true, force: true }));

const pending = async () => (await preview(ctx, runners)).changes.filter((c) => c.action !== "unchanged");

test("renders prefix_rule calls Codex can load, and reads them back", () => {
  const rules = cleanRules([
    { pattern: ["git", "push"], decision: "prompt", justification: 'Pushes "main" \\ elsewhere' },
    { pattern: ["rm", "-rf"], decision: "forbidden" },
    { pattern: ["npm", "test"], decision: "allow" },
  ]);
  const text = renderCodexRules(rules)!;
  assert.match(text, /^# Written by Kitroom/);
  assert.ok(text.includes('prefix_rule(\n    pattern = ["git", "push"],\n    decision = "prompt",\n    justification = "Pushes \\"main\\" \\\\ elsewhere",\n)'));
  assert.ok(text.includes('prefix_rule(\n    pattern = ["rm", "-rf"],\n    decision = "forbidden",\n)'));
  assert.deepEqual(parseKitroomRules(text), rules);
  assert.equal(renderCodexRules([]), null);
});

test("rejects rules Codex cannot take", () => {
  assert.throws(() => cleanRules([{ pattern: [], decision: "allow" }]), /needs a command/);
  assert.throws(() => cleanRules([{ pattern: ["git", " "], decision: "allow" }]), /needs a command/);
  assert.throws(() => cleanRules([{ pattern: ["git"], decision: "always" }]), /allow, prompt or forbidden/);
  assert.throws(() => cleanRules([{ pattern: ["a\nb"], decision: "allow" }]), /one line/);
  assert.throws(() => cleanRules([{ pattern: ["git"], decision: "allow" }, { pattern: ["git"], decision: "prompt" }]), /twice/);
});

test("Claude Code Bash prefix rules convert; exact commands and other tools are left out", () => {
  const r = rulesFromClaude({
    allow: ["Bash(npm run test:*)", "Bash(npm test)", "Read(./src/**)", "Bash(git status *)"],
    ask: ["Bash(git push:*)"],
    deny: ["Bash(rm -rf:*)", "Bash(*)", "Bash(curl * | sh:*)"],
  });
  assert.deepEqual(r.rules, [
    { pattern: ["rm", "-rf"], decision: "forbidden" },
    { pattern: ["git", "push"], decision: "prompt" },
    { pattern: ["npm", "run", "test"], decision: "allow" },
    { pattern: ["git", "status"], decision: "allow" },
  ]);
  assert.deepEqual(r.skipped.sort(), ["Bash(*)", "Bash(curl * | sh:*)", "Bash(npm test)"]);
});

test("writes only kitroom.rules; other rules files and config.toml stay; undo removes it", async () => {
  const defaults = join(home, ".codex/rules/default.rules");
  const config = join(home, ".codex/config.toml");
  await put(defaults, 'prefix_rule(pattern = ["ls"], decision = "allow")\n');
  await put(config, 'approval_policy = "on-request"\n');
  assert.deepEqual(await startCodexRules(ctx), []);
  assert.deepEqual(await pending(), [], "an empty list writes nothing");

  await saveCodexRules(ctx, [
    { pattern: ["git", "push"], decision: "prompt" },
    { pattern: ["npm", "test"], decision: "allow" },
  ]);
  const set = await preview(ctx, runners);
  const changes = set.changes.filter((c) => c.action !== "unchanged");
  assert.deepEqual(
    changes.map((c) => [c.path, c.action]),
    [[file, "create"]],
  );
  assert.deepEqual(set.warnings, [{ kind: "codex-allow-rules", commands: ["npm test"], project: false }]);
  const m = await apply(ctx, set, runners);
  assert.equal(await readFile(file, "utf8"), renderCodexRules((await readCodexRules(ctx))!));
  assert.equal(await readFile(defaults, "utf8"), 'prefix_rule(pattern = ["ls"], decision = "allow")\n');
  assert.equal(await readFile(config, "utf8"), 'approval_policy = "on-request"\n');
  assert.deepEqual(await pending(), []);

  // An allow rule already written is not warned about again.
  await saveCodexRules(ctx, [...(await readCodexRules(ctx))!, { pattern: ["cargo", "check"], decision: "allow" }]);
  assert.deepEqual((await preview(ctx, runners)).warnings, [{ kind: "codex-allow-rules", commands: ["cargo check"], project: false }]);

  await undo(ctx, m.id, runners);
  await assert.rejects(readFile(file, "utf8"));
});

test("emptying the list removes the file Kitroom wrote; stopping management leaves it", async () => {
  await saveCodexRules(ctx, [{ pattern: ["git", "push"], decision: "prompt" }]);
  await apply(ctx, await preview(ctx, runners), runners);

  await unmanageCodexRules(ctx);
  assert.deepEqual(await pending(), [], "not managed: the file stays");

  await saveCodexRules(ctx, []);
  const [c] = await pending();
  assert.equal(c!.path, file);
  assert.equal(c!.action, "delete");
});

test("a kitroom.rules Kitroom did not write is flagged; edits outside are reported as drift", async () => {
  await put(file, "# mine\n");
  await saveCodexRules(ctx, [{ pattern: ["git"], decision: "prompt" }]);
  const [c] = await pending();
  assert.equal(c!.unmanagedOverwrite, true);
  await apply(ctx, await preview(ctx, runners), runners);

  await writeFile(file, "# edited\n");
  assert.deepEqual(await detectDrift(ctx), [{ path: file, status: "modified", target: null }]);
});

test("project scope writes .codex/rules/kitroom.rules", async () => {
  const project = join(home, "work", "app");
  await mkdir(project, { recursive: true });
  ctx = { ...ctx, project };
  await saveCodexRules(ctx, [{ pattern: ["make"], decision: "allow" }]);
  const set = await preview(ctx, runners);
  assert.equal(set.changes[0]!.path, join(project, ".codex/rules/kitroom.rules"));
  assert.deepEqual(set.warnings, [{ kind: "codex-allow-rules", commands: ["make"], project: true }]);
});

// Codex hooks.json hooks (codex-hooks.ts, #50). Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PathContext } from "../types";
import { importHooks } from "./claude-hooks";
import { claudeHooksForCodex, importCodexHooks, readCodexHooks, saveCodexHooks } from "./codex-hooks";
import { adoptDrift, detectDrift } from "./drift";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, undo, type PipelineRunners } from "./pipeline";

let root: string, home: string, ctx: PathContext, file: string;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

const USER_HOOKS = `{
  "description": "my hooks",
  "hooks": {
    "SessionStart": [{ "matcher": "startup", "hooks": [{ "type": "command", "command": "echo hi", "statusMessage": "Saying hi", "commandWindows": "echo hi-win" }] }],
    "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "mcp_tool", "server": "guard", "tool": "check", "input": {} }] }]
  }
}
`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-codex-hooks-"));
  home = join(root, "home");
  ctx = { home, project: "", env: { KITROOM_HOME: join(root, "forge") } };
  file = join(home, ".codex/hooks.json");
});

afterEach(() => rm(root, { recursive: true, force: true }));

const pending = async () => (await preview(ctx, runners)).changes.filter((c) => c.action !== "unchanged");

test("import keeps hooks.json exactly; applying right after changes nothing", async () => {
  await put(file, USER_HOOKS);
  assert.deepEqual(await importCodexHooks(ctx), { events: 2, hooks: 2 });
  assert.deepEqual(await pending(), []);
  const view = (await readCodexHooks(ctx))!;
  assert.equal(view.PreToolUse![0]!.hooks[0]!.type, "mcp_tool", "other handler types are kept, read-only");
});

test("editing changes only `hooks`; other keys and fields stay; preview warns about new commands", async () => {
  await put(file, USER_HOOKS);
  await importCodexHooks(ctx);
  const view = (await readCodexHooks(ctx))!;
  view.SessionStart![0]!.hooks[0]!.command = "echo hello";
  view.Stop = [{ matcher: "", hooks: [{ type: "command", command: "./notify.sh", timeout: 5 }] }];
  await saveCodexHooks(ctx, view);

  const set = await preview(ctx, runners);
  const [c] = set.changes.filter((x) => x.action !== "unchanged");
  assert.equal(c!.path, file);
  const after = JSON.parse(c!.after!);
  assert.equal(after.description, "my hooks");
  assert.deepEqual(after.hooks.SessionStart, [
    { matcher: "startup", hooks: [{ type: "command", command: "echo hello", statusMessage: "Saying hi", commandWindows: "echo hi-win" }] },
  ]);
  assert.equal(after.hooks.PreToolUse[0].hooks[0].type, "mcp_tool");
  assert.deepEqual(after.hooks.Stop, [{ hooks: [{ type: "command", command: "./notify.sh", timeout: 5 }] }]);
  assert.deepEqual(set.warnings, [
    {
      kind: "codex-hook-commands",
      project: false,
      commands: [
        { event: "SessionStart", command: "echo hello" },
        { event: "Stop", command: "./notify.sh" },
      ],
    },
  ]);

  const m = await apply(ctx, set, runners);
  assert.deepEqual(await pending(), []);
  await undo(ctx, m.id, runners);
  assert.equal(await readFile(file, "utf8"), USER_HOOKS);
});

test("Claude Code command hooks come over for events Codex has; nothing is saved", async () => {
  await put(
    join(home, ".claude/settings.json"),
    JSON.stringify({
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: '"$CLAUDE_PROJECT_DIR"/guard.sh', timeout: 10 }] }],
        Notification: [{ hooks: [{ type: "command", command: "say ping" }] }],
        Stop: [{ hooks: [{ type: "prompt", prompt: "check" }, { type: "command", command: "say done" }] }],
      },
    }),
  );
  await importHooks(ctx);
  const r = await claudeHooksForCodex(ctx);
  assert.deepEqual(r.hooks, {
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: '"$CLAUDE_PROJECT_DIR"/guard.sh', timeout: 10 }] }],
    Stop: [{ matcher: "", hooks: [{ type: "command", command: "say done" }] }],
  });
  assert.equal(r.skipped, 2, "Notification is not a Codex event; prompt hooks are Claude only");
  assert.equal(r.projectDir, 1);
  assert.equal(await readCodexHooks(ctx), null);
});

test("no hooks.json and no hooks: nothing is written; project scope warns about teammates", async () => {
  await importCodexHooks(ctx);
  assert.deepEqual(await pending(), []);

  const project = join(home, "work", "app");
  await mkdir(project, { recursive: true });
  ctx = { ...ctx, project };
  await saveCodexHooks(ctx, { Stop: [{ matcher: "", hooks: [{ type: "command", command: "say done" }] }] });
  const set = await preview(ctx, runners);
  assert.equal(set.changes[0]!.path, join(project, ".codex/hooks.json"));
  assert.deepEqual(JSON.parse(set.changes[0]!.after!), { hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } });
  assert.deepEqual(set.warnings, [{ kind: "codex-hook-commands", project: true, commands: [{ event: "Stop", command: "say done" }] }]);
});

test("an edit outside Kitroom can be kept", async () => {
  await saveCodexHooks(ctx, { Stop: [{ matcher: "", hooks: [{ type: "command", command: "say done" }] }] });
  await apply(ctx, await preview(ctx, runners), runners);
  await writeFile(file, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "say bye" }] }] } }));
  assert.deepEqual(await detectDrift(ctx), [{ path: file, status: "modified", target: { kind: "codexHooks" } }]);
  await adoptDrift(ctx, file);
  assert.equal((await readCodexHooks(ctx))!.Stop![0]!.hooks[0]!.command, "say bye");
  assert.deepEqual(await detectDrift(ctx), []);
  assert.deepEqual(await pending(), []);
});

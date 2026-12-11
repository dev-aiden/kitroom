// General Claude Code settings (model, effortLevel, permission mode, extra folders, env).
// Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { MASK } from "@kitroom/model";
import type { PathContext } from "../types";
import { generalPath, importGeneral, readManagedGeneral, saveManagedGeneral, unmanageGeneral } from "./claude-general";
import { importHooks } from "./claude-hooks";
import { displayChangeSet } from "./display";
import { nodeWorkerRunner } from "./node-runner";
import { importPermissions } from "./permissions";
import { apply, preview, undo, type PipelineRunners } from "./pipeline";

let root: string, home: string, ctx: PathContext, settings: string;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

const USER_SETTINGS = `{
  "model": "opus",
  "effortLevel": "high",
  "env": { "GITHUB_TOKEN": "ghp_secret", "DEBUG": "1" },
  "permissions": { "allow": ["Bash(npm test:*)"], "defaultMode": "acceptEdits", "additionalDirectories": ["../docs"] },
  "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "say done" }] }] },
  "apiKeyHelper": "/usr/local/bin/key",
  "theme": "dark"
}
`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-general-"));
  home = join(root, "home");
  ctx = { home, project: "", env: { KITROOM_HOME: join(root, "forge") } };
  settings = join(home, ".claude/settings.json");
});

afterEach(() => rm(root, { recursive: true, force: true }));

const pending = async () => (await preview(ctx, runners)).changes.filter((c) => c.action !== "unchanged");

test("import reads the managed keys; env is masked for the app; apply right after changes nothing", async () => {
  await put(settings, USER_SETTINGS);
  const shown = await importGeneral(ctx);
  assert.deepEqual(shown, {
    model: "opus",
    effortLevel: "high",
    defaultMode: "acceptEdits",
    additionalDirectories: ["../docs"],
    env: { GITHUB_TOKEN: MASK, DEBUG: MASK },
  });
  assert.match(await readFile(generalPath(ctx), "utf8"), /ghp_secret/);
  assert.deepEqual(await pending(), []);
  // Together with permissions and hooks, still nothing changes.
  await importPermissions(ctx);
  await importHooks(ctx);
  assert.deepEqual(await pending(), []);
});

test("saving masked env keeps the stored secret; only managed keys change; undo restores", async () => {
  await put(settings, USER_SETTINGS);
  await importGeneral(ctx);
  const shown = (await readManagedGeneral(ctx))!;
  await saveManagedGeneral(ctx, { ...shown, model: "sonnet", effortLevel: undefined, env: { ...shown.env, NEW_VAR: "x" }, additionalDirectories: [] });

  const set = await preview(ctx, runners);
  const [c] = set.changes.filter((x) => x.action !== "unchanged");
  const after = JSON.parse(c!.after!);
  assert.equal(after.model, "sonnet");
  assert.equal(after.effortLevel, undefined);
  assert.deepEqual(after.env, { GITHUB_TOKEN: "ghp_secret", DEBUG: "1", NEW_VAR: "x" });
  assert.deepEqual(after.permissions, { allow: ["Bash(npm test:*)"], defaultMode: "acceptEdits" });
  assert.equal(after.apiKeyHelper, "/usr/local/bin/key");
  assert.equal(after.theme, "dark");
  assert.deepEqual(after.hooks, { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] });
  assert.doesNotMatch(JSON.stringify(displayChangeSet(set).changes), /ghp_secret|\/usr\/local\/bin\/key/);

  const m = await apply(ctx, set, runners);
  assert.deepEqual(await pending(), []);
  await undo(ctx, m.id, runners);
  assert.equal(await readFile(settings, "utf8"), USER_SETTINGS);
});

test("warns about modes that skip prompts and about env values in project files", async () => {
  await saveManagedGeneral(ctx, { defaultMode: "bypassPermissions" });
  assert.deepEqual((await preview(ctx, runners)).warnings, [{ kind: "permission-mode", mode: "bypassPermissions" }]);

  const project = join(home, "work", "app");
  await mkdir(project, { recursive: true });
  ctx = { ...ctx, project };
  await assert.rejects(saveManagedGeneral(ctx, { defaultMode: "bypassPermissions" }), /ignores "bypassPermissions" in project settings/);
  await saveManagedGeneral(ctx, { defaultMode: "plan", env: { TOKEN: "abc", REF: "${HOME_TOKEN}", CLAUDE_CODE_SUBAGENT_MODEL: "haiku" } });
  const set = await preview(ctx, runners);
  assert.deepEqual(set.warnings, [{ kind: "project-settings-env", names: ["TOKEN"] }], "model names are not secrets");
  assert.deepEqual(JSON.parse(set.changes[0]!.after!), { env: { TOKEN: "abc", REF: "${HOME_TOKEN}", CLAUDE_CODE_SUBAGENT_MODEL: "haiku" }, permissions: { defaultMode: "plan" } });
});

test("values in shapes Kitroom does not read are kept; bad input is rejected", async () => {
  await put(settings, `{"env":{"A":1},"model":"opus"}`);
  await importGeneral(ctx);
  assert.deepEqual(await readManagedGeneral(ctx), { model: "opus" });
  await saveManagedGeneral(ctx, {});
  const [c] = await pending();
  assert.deepEqual(JSON.parse(c!.after!), { env: { A: 1 } }, "non-string env is not Kitroom's to remove");

  await assert.rejects(saveManagedGeneral(ctx, { env: { "BAD NAME": "x" } }), /not a valid environment variable/);
  await assert.rejects(saveManagedGeneral(ctx, { env: { NEW: MASK } }), /Enter a value/);
  await assert.rejects(saveManagedGeneral(ctx, { effortLevel: "max" as never }), /Unknown effort/);
  await assert.rejects(saveManagedGeneral(ctx, { defaultMode: "yolo" as never }), /Unknown permission mode/);
  await unmanageGeneral(ctx);
  assert.equal(await readManagedGeneral(ctx), null);
});

test("status line: imported as is, a new or changed command is listed in the preview, odd shapes are kept", async () => {
  // Written in another key order: import → apply changes nothing.
  await put(settings, `{"statusLine":{"command":"~/.claude/statusline.sh","padding":0,"type":"command"},"theme":"dark"}\n`);
  assert.deepEqual(await importGeneral(ctx), { statusLine: { command: "~/.claude/statusline.sh", padding: 0 } });
  assert.deepEqual(await pending(), []);

  await saveManagedGeneral(ctx, { statusLine: { command: "  jq -r '.model.display_name'  ", refreshInterval: 5 } });
  const set = await preview(ctx, runners);
  assert.deepEqual(JSON.parse(set.changes[0]!.after!), {
    statusLine: { type: "command", command: "jq -r '.model.display_name'", refreshInterval: 5 },
    theme: "dark",
  });
  assert.deepEqual(set.warnings, [{ kind: "hook-commands", commands: [{ event: "statusLine", command: "jq -r '.model.display_name'" }], project: false }]);
  await apply(ctx, set, runners);

  // Only padding changes: same command, no warning.
  await saveManagedGeneral(ctx, { statusLine: { command: "jq -r '.model.display_name'", refreshInterval: 5, padding: 2 } });
  assert.deepEqual((await preview(ctx, runners)).warnings, []);

  // An empty command removes the key.
  await saveManagedGeneral(ctx, { statusLine: { command: " " } });
  assert.deepEqual(JSON.parse((await pending())[0]!.after!), { theme: "dark" });

  await assert.rejects(saveManagedGeneral(ctx, { statusLine: { command: "x", padding: -1 } }), /padding/);
  await assert.rejects(saveManagedGeneral(ctx, { statusLine: { command: "x", refreshInterval: 0.5 } }), /refresh interval/);

  // A status line with fields Kitroom does not know is not imported and not removed.
  await unmanageGeneral(ctx);
  const odd = `{"statusLine":{"type":"command","command":"x","future":true}}\n`;
  await put(settings, odd);
  assert.deepEqual(await importGeneral(ctx), {});
  assert.deepEqual(await pending(), []);
  assert.equal(await readFile(settings, "utf8"), odd);
});

test("model-only env vars are shown as written; other env values stay hidden", async () => {
  await saveManagedGeneral(ctx, { env: { CLAUDE_CODE_SUBAGENT_MODEL: "haiku", API_KEY: "abc" } });
  assert.deepEqual((await readManagedGeneral(ctx))?.env, { CLAUDE_CODE_SUBAGENT_MODEL: "haiku", API_KEY: MASK });
  const set = await preview(ctx, runners);
  const shown = JSON.stringify(displayChangeSet(set).changes);
  assert.match(shown, /CLAUDE_CODE_SUBAGENT_MODEL\\": \\"haiku/);
  assert.doesNotMatch(shown, /"abc|\\"abc/);
});

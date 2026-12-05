// Claude Code keybindings. Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keystrokeProblem } from "@kitroom/model";
import type { PathContext } from "../types";
import { importKeybindings, readManagedKeybindings, saveManagedKeybindings, unmanageKeybindings } from "./claude-keybindings";
import { adoptDrift, detectDrift } from "./drift";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, undo, type PipelineRunners } from "./pipeline";

let root: string, home: string, ctx: PathContext, file: string;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-keys-"));
  home = join(root, "home");
  ctx = { home, project: "", env: { KITROOM_HOME: join(root, "forge") } };
  file = join(home, ".claude/keybindings.json");
});
afterEach(() => rm(root, { recursive: true, force: true }));

const pending = async () => (await preview(ctx, runners)).changes.filter((c) => c.action !== "unchanged");

// Compact formatting on purpose: a file that means the same must stay as it is.
const USER_FILE = `{"$schema":"https://www.schemastore.org/claude-code-keybindings.json","bindings":[{"context":"Chat","bindings":{"ctrl+e":"chat:externalEditor","ctrl+s":null}}],"custom":1}\n`;

test("keystroke checks catch what Claude Code silently ignores", () => {
  assert.equal(keystrokeProblem("ctrl+k ctrl+s"), null);
  assert.equal(keystrokeProblem("Shift+Tab"), null);
  assert.equal(keystrokeProblem("meta+p"), null);
  assert.equal(keystrokeProblem("ctrl+ k"), "space-near-plus");
  assert.equal(keystrokeProblem("ctl+k"), "unknown-modifier");
  assert.equal(keystrokeProblem("ctrl+enterr"), "unknown-key");
  assert.equal(keystrokeProblem("ctrl+c"), "reserved");
  assert.equal(keystrokeProblem("ctrl+x ctrl+c"), null, "only a single Ctrl+C is reserved");
  assert.equal(keystrokeProblem(" "), "empty");
});

test("import keeps the file exactly; edits write only bindings; undo restores", async () => {
  await mkdir(join(home, ".claude"), { recursive: true });
  await writeFile(file, USER_FILE);
  assert.deepEqual(await importKeybindings(ctx), { bindings: 2 });
  assert.deepEqual(await readManagedKeybindings(ctx), {
    bindings: [
      { context: "Chat", key: "ctrl+e", action: "chat:externalEditor" },
      { context: "Chat", key: "ctrl+s", action: null },
    ],
  });
  assert.deepEqual(await pending(), []);

  const view = (await readManagedKeybindings(ctx))!;
  await saveManagedKeybindings(ctx, { bindings: [...view.bindings, { context: "Global", key: "meta+g", action: "command:compact" }] });
  const set = await preview(ctx, runners);
  const [c] = set.changes.filter((x) => x.action !== "unchanged");
  assert.deepEqual(JSON.parse(c!.after!), {
    $schema: "https://www.schemastore.org/claude-code-keybindings.json",
    bindings: [
      { context: "Chat", bindings: { "ctrl+e": "chat:externalEditor", "ctrl+s": null } },
      { context: "Global", bindings: { "meta+g": "command:compact" } },
    ],
    custom: 1,
  });
  const m = await apply(ctx, set, runners);
  await undo(ctx, m.id, runners);
  assert.equal(await readFile(file, "utf8"), USER_FILE);
});

test("bad rows are rejected; project scope is refused; a new file gets the schema header", async () => {
  await importKeybindings(ctx); // no file yet
  assert.deepEqual(await pending(), [], "nothing to create while empty");
  const bad = (context: string, key: string, action: string | null) => saveManagedKeybindings(ctx, { bindings: [{ context, key, action }] });
  await assert.rejects(bad("Chat", "ctrl+ k", "chat:submit"), /space next to \+/);
  await assert.rejects(bad("Chat", "ctrl+c", "chat:submit"), /cannot be changed/);
  await assert.rejects(bad("Chat", "ctrl+k", ""), /choose an action/);
  await assert.rejects(bad("Bad Context", "ctrl+k", "chat:submit"), /context name/);
  await assert.rejects(
    saveManagedKeybindings(ctx, { bindings: [{ context: "Chat", key: "ctrl+k", action: "a" }, { context: "Chat", key: "Control+K", action: "b" }] }),
    /used twice/,
  );

  await saveManagedKeybindings(ctx, { bindings: [{ context: "Chat", key: "ctrl+e", action: "chat:externalEditor" }] });
  const [c] = await pending();
  assert.match(c!.after!, /"\$schema": "https:\/\/www.schemastore.org\/claude-code-keybindings.json"/);

  const project = join(home, "work", "app");
  await mkdir(project, { recursive: true });
  const pctx = { ...ctx, project };
  await assert.rejects(saveManagedKeybindings(pctx, { bindings: [] }), /only from your global settings/);
  assert.equal(await readManagedKeybindings(pctx), null);
});

test("an outside edit can be kept; unmanaging leaves the file", async () => {
  await importKeybindings(ctx);
  await saveManagedKeybindings(ctx, { bindings: [{ context: "Chat", key: "ctrl+e", action: "chat:externalEditor" }] });
  await apply(ctx, await preview(ctx, runners), runners);
  await writeFile(file, `{"bindings":[{"context":"Chat","bindings":{"ctrl+g":"chat:externalEditor"}}]}\n`);
  const [d] = await detectDrift(ctx);
  assert.deepEqual(d!.target, { kind: "keybindings" });
  await adoptDrift(ctx, d!.path);
  assert.deepEqual((await readManagedKeybindings(ctx))!.bindings, [{ context: "Chat", key: "ctrl+g", action: "chat:externalEditor" }]);
  assert.deepEqual(await pending(), []);

  await unmanageKeybindings(ctx);
  assert.deepEqual(await pending(), []);
  assert.match(await readFile(file, "utf8"), /ctrl\+g/);
});

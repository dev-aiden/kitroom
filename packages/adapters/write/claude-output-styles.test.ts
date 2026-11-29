// Claude Code output styles. Runs in a fake HOME.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PathContext } from "../types";
import { importGeneral, saveManagedGeneral } from "./claude-general";
import {
  deleteOutputStyle,
  importOutputStyles,
  listOutputStyles,
  parseOutputStyle,
  renderOutputStyle,
  saveOutputStyle,
  unmanageOutputStyles,
} from "./claude-output-styles";
import { nodeWorkerRunner } from "./node-runner";
import { apply, preview, undo, type PipelineRunners } from "./pipeline";

let root: string, home: string, ctx: PathContext, dir: string;
const runners: PipelineRunners = { worker: nodeWorkerRunner, claude: null };

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

// Unusual but valid formatting: quotes, an unknown key, no blank line after the frontmatter.
const TEACHER = `---
name: "Teacher"
description: Explains as it goes
keep-coding-instructions: true
force-for-plugin: false
---
# Teacher

Explain each change.
`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "kitroom-styles-"));
  home = join(root, "home");
  ctx = { home, project: "", env: { KITROOM_HOME: join(root, "forge") } };
  dir = join(home, ".claude/output-styles");
});

afterEach(() => rm(root, { recursive: true, force: true }));

const pending = async () => (await preview(ctx, runners)).changes.filter((c) => c.action !== "unchanged");

test("parse and render: unchanged styles keep their text, unknown keys are kept", () => {
  const s = parseOutputStyle("teacher", TEACHER);
  assert.deepEqual(s, {
    id: "teacher",
    name: "Teacher",
    description: "Explains as it goes",
    keepCodingInstructions: true,
    body: "# Teacher\n\nExplain each change.\n",
    extra: { "force-for-plugin": false },
  });
  assert.equal(renderOutputStyle(s, TEACHER), TEACHER);
  assert.equal(
    renderOutputStyle({ ...s, keepCodingInstructions: false }, TEACHER),
    "---\nname: Teacher\ndescription: Explains as it goes\nforce-for-plugin: false\n---\n\n# Teacher\n\nExplain each change.\n",
  );
  assert.deepEqual(parseOutputStyle("plain", "Just text\n"), { id: "plain", keepCodingInstructions: false, body: "Just text\n" });
  assert.throws(() => parseOutputStyle("bad", "---\nname: [\n---\nx"));
});

test("import copies the files as they are; apply right after changes nothing; outputStyle is a general setting", async () => {
  await put(join(dir, "teacher.md"), TEACHER);
  await put(join(dir, "plain.md"), "Answer in one sentence.\n");
  await put(join(dir, "bad name.md"), "x");
  await put(join(dir, "broken.md"), "---\nname: [\n---\nx");
  await put(join(home, ".claude/settings.json"), `{"outputStyle":"Teacher"}`);
  const r = await importOutputStyles(ctx);
  assert.deepEqual(r.added, ["plain", "teacher"]);
  assert.deepEqual(r.skipped, [
    { name: "bad name.md", reason: "bad-name" },
    { name: "broken.md", reason: "unreadable" },
  ]);
  assert.deepEqual(await importGeneral(ctx), { outputStyle: "Teacher" });
  assert.deepEqual(await pending(), []);

  await saveManagedGeneral(ctx, { outputStyle: "Explanatory" });
  const [c] = await pending();
  assert.deepEqual(JSON.parse(c!.after!), { outputStyle: "Explanatory" });
});

test("create, rename and delete styles; undo restores; unmanaging leaves the files", async () => {
  await importOutputStyles(ctx); // nothing yet: starts managing an empty list
  assert.deepEqual(await listOutputStyles(ctx), []);
  await saveOutputStyle(ctx, { id: "reviewer", description: "Reviews only", keepCodingInstructions: true, body: "Do not edit files." });
  let set = await preview(ctx, runners);
  assert.deepEqual(
    set.changes.map((c) => [c.path.replaceAll("\\", "/").split("/").slice(-2).join("/"), c.action]),
    [["output-styles/reviewer.md", "create"]],
  );
  assert.equal(set.changes[0]!.after, "---\ndescription: Reviews only\nkeep-coding-instructions: true\n---\n\nDo not edit files.\n");
  await apply(ctx, set, runners);

  await assert.rejects(saveOutputStyle(ctx, { id: "a b", keepCodingInstructions: false, body: "x" }), /file name/);
  await assert.rejects(saveOutputStyle(ctx, { id: "x", keepCodingInstructions: false, body: " " }), /instructions/);

  await saveOutputStyle(ctx, { id: "review", description: "Reviews only", keepCodingInstructions: true, body: "Do not edit files." }, "reviewer");
  set = await preview(ctx, runners);
  assert.deepEqual(
    set.changes.map((c) => [c.path.replaceAll("\\", "/").split("/").slice(-1)[0], c.action]),
    [["review.md", "create"], ["reviewer.md", "delete"]],
  );
  const m = await apply(ctx, set, runners);
  await undo(ctx, m.id, runners);
  assert.match(await readFile(join(dir, "reviewer.md"), "utf8"), /Do not edit files/);

  await deleteOutputStyle(ctx, "review");
  await unmanageOutputStyles(ctx);
  assert.equal(await listOutputStyles(ctx), null);
  assert.deepEqual(await pending(), [], "files stay when output styles are no longer managed");
});

test("project styles go to .claude/output-styles", async () => {
  const project = join(home, "work", "app");
  await mkdir(project, { recursive: true });
  ctx = { ...ctx, project };
  await saveOutputStyle(ctx, { id: "team", keepCodingInstructions: false, body: "Use our glossary." });
  const set = await preview(ctx, runners);
  assert.equal(set.changes[0]!.path, join(project, ".claude/output-styles/team.md"));
  assert.equal(set.changes[0]!.after, "Use our glossary.\n");
});

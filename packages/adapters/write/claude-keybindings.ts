// Claude Code keybindings, managed by Kitroom (global only: Claude Code reads
// only the user's file):
//
//   ~/.kitroom/source/claude-keybindings.json   the keybindings.json object, as is
//
// Written to ~/.claude/keybindings.json as a whole. A file that means the same
// (other formatting) is kept byte for byte. Top-level keys other than `bindings`
// ($schema, $docs, ...) are kept. Claude Code only; Codex has no such file.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keystrokeProblem, normalizeKeystroke, type ClaudeKeybinding, type ManagedKeybindings } from "@kitroom/model";
import { claudePaths } from "../claude/paths";
import { Reader } from "../shared/read-utils";
import type { PathContext } from "../types";
import { forgePaths, writeFileAtomic } from "./store";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const CONTEXT = /^[A-Za-z][A-Za-z0-9]*$/;

/** What Claude Code's /keybindings puts at the top of a new file. */
const NEW_FILE_HEADER = {
  $schema: "https://www.schemastore.org/claude-code-keybindings.json",
  $docs: "https://code.claude.com/docs/en/keybindings",
};

export const keybindingsSource = (ctx: PathContext) => join(forgePaths(ctx).source, "claude-keybindings.json");
export const keybindingsFile = (ctx: PathContext) => claudePaths(ctx).global.keybindings;

function assertGlobal(ctx: PathContext) {
  if (ctx.project) throw new Error("Claude Code reads keybindings only from your global settings (~/.claude/keybindings.json).");
}

/** Checks Claude Code's shape: { bindings: [{ context, bindings: { key: action | null } }] }. */
export function asKeybindingsFile(v: unknown): Json {
  if (!isObject(v)) throw new Error("keybindings.json is not a JSON object");
  const blocks = v.bindings ?? [];
  if (!Array.isArray(blocks)) throw new Error('"bindings" must be a list');
  for (const b of blocks) {
    if (!isObject(b) || typeof b.context !== "string" || !isObject(b.bindings)) throw new Error('each entry of "bindings" needs a "context" and a "bindings" object');
    if (Object.values(b.bindings).some((a) => a !== null && typeof a !== "string")) throw new Error(`actions in ${b.context} must be text or null`);
  }
  return v;
}

export async function readStoredKeybindings(ctx: PathContext): Promise<Json | null> {
  if (ctx.project) return null;
  const r = new Reader();
  const data = await r.json(keybindingsSource(ctx));
  return data === undefined ? null : asKeybindingsFile(data);
}

const write = (ctx: PathContext, file: Json) => writeFileAtomic(keybindingsSource(ctx), `${JSON.stringify(file, null, 2)}\n`);

export function toView(file: Json): ManagedKeybindings {
  const rows: ClaudeKeybinding[] = [];
  for (const b of (file.bindings as { context: string; bindings: Record<string, string | null> }[] | undefined) ?? []) {
    for (const [key, action] of Object.entries(b.bindings)) rows.push({ context: b.context, key, action });
  }
  return { bindings: rows };
}

/** Builds the file from the app's rows; other top-level keys come from `stored`. */
export function fromView(view: ManagedKeybindings, stored: Json): Json {
  if (!isObject(view) || !Array.isArray(view.bindings)) throw new Error("bindings must be a list");
  const blocks = new Map<string, Record<string, string | null>>();
  const seen = new Map<string, string>();
  for (const row of view.bindings) {
    const context = typeof row.context === "string" ? row.context.trim() : "";
    const key = typeof row.key === "string" ? row.key.trim().replace(/\s+/g, " ") : "";
    if (!CONTEXT.test(context)) throw new Error(`"${context}" is not a context name.`);
    const problem = keystrokeProblem(key);
    if (problem) throw new Error(`${context}: "${key}" ${PROBLEM_TEXT[problem]}`);
    const action = row.action === null ? null : typeof row.action === "string" ? row.action.trim() : "";
    if (action === "") throw new Error(`${context}: choose an action for ${key}, or turn the key off.`);
    const id = `${context}\u0000${normalizeKeystroke(key)}`;
    if (seen.has(id)) throw new Error(`${context}: ${key} is used twice (also as ${seen.get(id)}).`);
    seen.set(id, key);
    const block = blocks.get(context) ?? {};
    block[key] = action;
    blocks.set(context, block);
  }
  return { ...stored, bindings: [...blocks].map(([context, bindings]) => ({ context, bindings })) };
}

const PROBLEM_TEXT: Record<NonNullable<ReturnType<typeof keystrokeProblem>>, string> = {
  empty: "is empty.",
  "space-near-plus": "has a space next to +, so Claude Code reads it as two keys.",
  "unknown-modifier": "has a modifier Claude Code does not know (use ctrl, shift, alt/meta, cmd).",
  "unknown-key": "is not a key Claude Code knows (one character, or a name like enter, tab, up).",
  reserved: "cannot be changed in Claude Code (the terminal sends it as another key, or Claude Code needs it).",
};

export async function readManagedKeybindings(ctx: PathContext): Promise<ManagedKeybindings | null> {
  const stored = await readStoredKeybindings(ctx);
  return stored && toView(stored);
}

export async function saveManagedKeybindings(ctx: PathContext, view: ManagedKeybindings): Promise<ManagedKeybindings> {
  assertGlobal(ctx);
  const next = fromView(view, (await readStoredKeybindings(ctx)) ?? NEW_FILE_HEADER);
  await write(ctx, next);
  return toView(next);
}

export async function unmanageKeybindings(ctx: PathContext): Promise<void> {
  await rm(keybindingsSource(ctx), { force: true });
}

/** Starts managing ~/.claude/keybindings.json, kept exactly as it is. */
export async function importKeybindings(ctx: PathContext): Promise<{ bindings: number }> {
  assertGlobal(ctx);
  const existing = await readStoredKeybindings(ctx);
  if (existing) return { bindings: toView(existing).bindings.length };
  const r = new Reader();
  const path = keybindingsFile(ctx);
  const data = await r.json(path);
  if (r.issues.length) throw new Error(`Could not read ${path}: ${r.issues[0]!.message}`);
  const file = data === undefined ? { ...NEW_FILE_HEADER, bindings: [] } : asKeybindingsFile(data);
  await write(ctx, file);
  return { bindings: toView(file).bindings.length };
}

/** The keybindings.json text to write: `before` itself when it means the same; null when there is nothing to create. */
export function buildKeybindings(before: string | null, stored: Json): string | null {
  if (before !== null) {
    try {
      if (isDeepStrictEqual(JSON.parse(before), stored)) return before;
    } catch {
      // unreadable: replaced (the preview shows it)
    }
  } else if (toView(stored).bindings.length === 0) {
    return null;
  }
  return `${JSON.stringify(stored, null, 2)}\n`;
}

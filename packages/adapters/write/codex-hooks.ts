// Codex hooks (hooks.json `hooks`), managed by Kitroom (#50):
//
//   ~/.kitroom/source/codex-hooks.json   { "hooks": <Codex's hooks object, as is> }   (mode 0600)
//
// Codex's hooks.json has the same shape as Claude Code's settings.json `hooks`
// (event → matcher groups → handlers; Codex hooks documentation, 2026-12), so the
// object is stored and written exactly as the user wrote it, like Claude Code hooks
// (claude-hooks.ts). Only the `hooks` key of ~/.codex/hooks.json (or the project's
// .codex/hooks.json) changes; other keys such as `description` stay. Inline
// `[hooks]` tables in config.toml are not read or changed.
//
// Codex skips new or changed hooks until the user trusts them with /hooks, and
// reads project hooks only in trusted projects: Kitroom does not get around either.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { CODEX_HOOK_EVENTS, type ManagedHooks } from "@kitroom/model";
import { codexPaths } from "../codex/paths";
import type { PathContext } from "../types";
import { asRawHooks, fromView, readStoredHooks, toView, type RawHooks } from "./claude-hooks";
import { forgePaths, writeFileAtomic } from "./store";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);

export function codexHooksSourcePath(ctx: PathContext): string {
  return join(forgePaths(ctx).source, "codex-hooks.json");
}

export function codexHooksFile(ctx: PathContext): string {
  return codexPaths(ctx)[ctx.project ? "project" : "global"].hooks;
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

export async function readStoredCodexHooks(ctx: PathContext): Promise<RawHooks | null> {
  const text = await readText(codexHooksSourcePath(ctx));
  if (text === null) return null;
  return asRawHooks((JSON.parse(text) as { hooks?: unknown }).hooks);
}

async function writeStored(ctx: PathContext, hooks: RawHooks): Promise<void> {
  // Handlers may hold tokens (mcp_tool inputs): user-only permissions.
  await writeFileAtomic(codexHooksSourcePath(ctx), `${JSON.stringify({ hooks }, null, 2)}\n`, 0o600);
}

export async function readCodexHooks(ctx: PathContext): Promise<ManagedHooks | null> {
  const raw = await readStoredCodexHooks(ctx);
  return raw === null ? null : toView(raw);
}

export async function saveCodexHooks(ctx: PathContext, view: ManagedHooks): Promise<ManagedHooks> {
  const stored = (await readStoredCodexHooks(ctx)) ?? {};
  const next = fromView(view, stored);
  await writeStored(ctx, next);
  return toView(next);
}

export async function unmanageCodexHooks(ctx: PathContext): Promise<void> {
  await rm(codexHooksSourcePath(ctx), { force: true });
}

const count = (raw: RawHooks) => ({
  events: Object.keys(raw).length,
  hooks: Object.values(raw).flat().reduce((n, g) => n + (g.hooks as unknown[]).length, 0),
});

/** Starts managing the scope's hooks.json `hooks`, kept exactly as they are. */
export async function importCodexHooks(ctx: PathContext): Promise<{ events: number; hooks: number }> {
  const existing = await readStoredCodexHooks(ctx);
  if (existing) return count(existing);
  const path = codexHooksFile(ctx);
  const text = await readText(path);
  let raw: RawHooks = {};
  if (text !== null) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error(`Could not read ${path}: ${(e as Error).message}`);
    }
    if (!isObject(data)) throw new Error(`${path} is not a JSON object.`);
    raw = asRawHooks(data.hooks);
  }
  await writeStored(ctx, raw);
  return count(raw);
}

/** hooks.json with only `hooks` replaced. Null when there is nothing to write. */
export function buildCodexHooksFile(before: string | null, hooks: RawHooks): string | null {
  if (before === null) return Object.keys(hooks).length ? `${JSON.stringify({ hooks }, null, 2)}\n` : null;
  const data = JSON.parse(before) as unknown;
  if (!isObject(data)) throw new Error("hooks.json is not a JSON object");
  if (JSON.stringify(data.hooks ?? {}) === JSON.stringify(hooks)) return before; // same meaning: keep the text
  return `${JSON.stringify({ ...data, hooks }, null, 2)}\n`;
}

/**
 * Claude Code's command hooks (Kitroom's stored list) in the shape the Codex list
 * takes, for events Codex has. Both use the same shape and the same tool names in
 * matchers (Bash, Edit, Write, mcp__…). Other hook types are left out. Nothing is
 * saved: the app adds the groups it does not have yet to the list being edited.
 */
export async function claudeHooksForCodex(ctx: PathContext): Promise<{ hooks: ManagedHooks; skipped: number; projectDir: number }> {
  const claude = await readStoredHooks(ctx);
  if (!claude) throw new Error("Kitroom does not manage Claude Code hooks yet.");
  const out: ManagedHooks = {};
  let skipped = 0;
  let projectDir = 0;
  for (const [event, groups] of Object.entries(claude)) {
    for (const g of groups) {
      const hooks: ManagedHooks[string][number]["hooks"] = [];
      for (const h of g.hooks as Json[]) {
        if (!CODEX_HOOK_EVENTS.includes(event) || h.type !== "command" || typeof h.command !== "string") {
          skipped++;
          continue;
        }
        hooks.push({ type: "command", command: h.command, ...(typeof h.timeout === "number" ? { timeout: h.timeout } : {}) });
        if (h.command.includes("CLAUDE_PROJECT_DIR")) projectDir++;
      }
      if (hooks.length) (out[event] ??= []).push({ matcher: typeof g.matcher === "string" ? g.matcher : "", hooks });
    }
  }
  return { hooks: out, skipped, projectDir };
}

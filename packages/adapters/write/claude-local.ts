// Turning skills and project MCP servers off in one project, for yourself only (#10).
//
// Claude Code's own ways, from its docs (2026-12):
// - `skillOverrides: { "<skill>": "off" }` hides a skill (personal or project, not
//   one from a marketplace plugin). The `/skills` menu saves it to
//   `.claude/settings.local.json`, so Kitroom writes it there too.
// - `disabledMcpjsonServers: ["<server>"]` rejects servers of the project's
//   `.mcp.json`.
// A user-scope MCP server can only be turned off per project in `~/.claude.json`
// (the `/mcp` panel), which Kitroom never writes.
//
// Kitroom keeps the set of names that are off. It writes only those two keys of
// settings.local.json and leaves every other key and every skillOverrides value other
// than "off" (name-only, user-invocable-only, on) as it is.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { claudePaths } from "../claude/paths";
import { readClaude } from "../claude/read";
import { Reader } from "../shared/read-utils";
import type { PathContext } from "../types";
import { forgePaths, listSkills, writeFileAtomic } from "./store";

export interface ClaudeLocalOff {
  /** Skill names hidden in this project (`skillOverrides` value "off"). */
  skills: string[];
  /** `.mcp.json` servers rejected in this project (`disabledMcpjsonServers`). */
  mcpjson: string[];
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function claudeLocalSource(ctx: PathContext): string {
  return join(forgePaths(ctx).source, "claude-local.json");
}

export function claudeLocalFile(ctx: PathContext): string {
  return claudePaths(ctx).project.localSettings;
}

const clean = (names: unknown): string[] =>
  Array.isArray(names) ? [...new Set(names.filter((n): n is string => typeof n === "string" && NAME.test(n)))].sort((a, b) => a.localeCompare(b)) : [];

/** The off lists in a settings.local.json value. */
export function localOffFrom(settings: unknown): ClaudeLocalOff {
  const s = isObject(settings) ? settings : {};
  const overrides = isObject(s.skillOverrides) ? s.skillOverrides : {};
  return {
    skills: clean(Object.entries(overrides).filter(([, v]) => v === "off").map(([k]) => k)),
    mcpjson: clean(s.disabledMcpjsonServers),
  };
}

/** Kitroom's lists for this project, or null when it does not manage them (or in global scope). */
export async function readStoredLocal(ctx: PathContext): Promise<ClaudeLocalOff | null> {
  if (!ctx.project) return null;
  const data = await new Reader().json(claudeLocalSource(ctx));
  return data === undefined ? null : localOffFrom({ skillOverrides: Object.fromEntries(clean((data as Json).skills).map((n) => [n, "off"])), disabledMcpjsonServers: (data as Json).mcpjson });
}

/** What the project's settings.local.json turns off now. */
export async function readLocalFile(ctx: PathContext): Promise<ClaudeLocalOff> {
  if (!ctx.project) throw new Error("Turning items off is per project. Choose a project first.");
  return localOffFrom(await new Reader().json(claudeLocalFile(ctx)));
}

export async function saveLocal(ctx: PathContext, value: ClaudeLocalOff): Promise<ClaudeLocalOff> {
  if (!ctx.project) throw new Error("Turning items off is per project. Choose a project first.");
  const bad = [...(value?.skills ?? []), ...(value?.mcpjson ?? [])].find((n) => typeof n !== "string" || !NAME.test(n));
  if (bad !== undefined) throw new Error(`Not a skill or server name: ${String(bad).slice(0, 80)}`);
  const next = { skills: clean(value.skills), mcpjson: clean(value.mcpjson) };
  await writeFileAtomic(claudeLocalSource(ctx), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

export async function unmanageLocal(ctx: PathContext): Promise<void> {
  await rm(claudeLocalSource(ctx), { force: true });
}

/**
 * The new settings.local.json text, `before` itself when it already means the same,
 * or null when there is no file and nothing to turn off.
 */
export function buildLocalSettings(before: string | null, off: ClaudeLocalOff): string | null {
  const base = before === null ? {} : (JSON.parse(before) as unknown);
  if (!isObject(base)) throw new Error("settings.local.json is not a JSON object");
  const next: Json = { ...base };
  const overrides: Json = { ...(isObject(base.skillOverrides) ? base.skillOverrides : {}) };
  for (const [k, v] of Object.entries(overrides)) if (v === "off" && !off.skills.includes(k)) delete overrides[k];
  for (const k of off.skills) overrides[k] = "off";
  if (Object.keys(overrides).length) next.skillOverrides = overrides;
  else delete next.skillOverrides;
  if (off.mcpjson.length) next.disabledMcpjsonServers = off.mcpjson;
  else if (Array.isArray(base.disabledMcpjsonServers) || base.disabledMcpjsonServers === undefined) delete next.disabledMcpjsonServers;
  // Same lists (perhaps in another order): keep the file as it is. Other keys and
  // other skillOverrides values are never changed above.
  if (before !== null && isDeepStrictEqual(localOffFrom(base), localOffFrom(next))) return before;
  if (before === null && Object.keys(next).length === 0) return null;
  return `${JSON.stringify(next, null, 2)}\n`;
}

export interface ClaudeLocalState {
  /** Kitroom manages the off lists of this project. */
  managed: boolean;
  /** Kitroom's lists when managed, otherwise what settings.local.json turns off now. */
  off: ClaudeLocalOff;
  /** Skills Claude Code has here (personal and project, Kitroom's included). Plugin skills are not listed: skillOverrides does not reach them. */
  skills: { name: string; from: "global" | "project" }[];
  /** Servers of the project's .mcp.json. */
  mcpjson: string[];
  /** Personal MCP servers: only Claude Code's /mcp panel turns these off per project. */
  otherMcp: string[];
}

export async function localState(ctx: PathContext): Promise<ClaudeLocalState> {
  if (!ctx.project) throw new Error("Turning items off is per project. Choose a project first.");
  const [stored, file, config, globalSkills, projectSkills] = await Promise.all([
    readStoredLocal(ctx),
    readLocalFile(ctx),
    readClaude(ctx),
    listSkills({ ...ctx, project: "" }).catch(() => []),
    listSkills(ctx).catch(() => []),
  ]);
  const skills = new Map<string, "global" | "project">();
  for (const s of config.skills) skills.set(s.name, s.source.scope === "global" ? "global" : "project");
  for (const s of globalSkills) if (s.targets.includes("claude") && !skills.has(s.name)) skills.set(s.name, "global");
  for (const s of projectSkills) if (s.targets.includes("claude")) skills.set(s.name, "project");
  const off = stored ?? file;
  for (const n of off.skills) if (!skills.has(n)) skills.set(n, "project");
  const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort((a, b) => a.localeCompare(b));
  const mcpjson = sorted([...config.mcpServers.filter((m) => m.source.scope === "project").map((m) => m.name), ...off.mcpjson]);
  return {
    managed: stored !== null,
    off,
    skills: [...skills].map(([name, from]) => ({ name, from })).sort((a, b) => a.name.localeCompare(b.name)),
    mcpjson,
    otherMcp: sorted(config.mcpServers.filter((m) => m.source.scope !== "project" && !mcpjson.includes(m.name)).map((m) => m.name)),
  };
}

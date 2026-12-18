// Shared files Kitroom writes only part of (Claude Code settings.json, Codex
// config.toml, project .mcp.json). Other apps change the rest all the time
// (Claude Code saves the theme into settings.json, for example), so "changed
// outside Kitroom" for these files means: the part Kitroom manages changed.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { parse as parseToml } from "smol-toml";
import { PERMISSION_ACTIONS } from "@kitroom/model";
import { claudePaths } from "../claude/paths";
import { codexPaths } from "../codex/paths";
import type { PathContext } from "../types";
import { generalFrom } from "./claude-general";
import { localOffFrom } from "./claude-local";
import { codexGeneralPath } from "./codex-general";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Stable JSON: object keys sorted, so key order is not a change. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (isObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}

/** The shared files of the scope, by what they hold. */
export function sharedFiles(ctx: PathContext): { settings: string; codexConfig: string; mcpJson: string | null; localSettings: string | null } {
  const scope = ctx.project ? "project" : "global";
  return {
    settings: claudePaths(ctx)[scope].settings,
    codexConfig: codexPaths(ctx)[scope].config,
    mcpJson: ctx.project ? claudePaths(ctx).project.mcpJson : null,
    localSettings: ctx.project ? claudePaths(ctx).project.localSettings : null,
  };
}

/**
 * A fingerprint of the part of a shared file Kitroom manages, or null when the
 * file is not a shared file (Kitroom owns all of it). Unreadable text gets a
 * fingerprint of its own, so it counts as changed.
 */
export function managedPartsHash(ctx: PathContext, path: string, text: string, legacy = false): string | null {
  const f = sharedFiles(ctx);
  let part: unknown;
  try {
    if (path === f.settings) {
      const s = JSON.parse(text) as Json;
      const perms = isObject(s.permissions) ? s.permissions : {};
      part = {
        permissions: Object.fromEntries(PERMISSION_ACTIONS.map((a) => [a, Array.isArray(perms[a]) ? (perms[a] as unknown[]).map(String).sort() : []])),
        hooks: s.hooks ?? null,
        general: generalFrom(s),
      };
    } else if (path === f.codexConfig) {
      const config = parseToml(text) as Json;
      // `model` counts only while Kitroom manages it (codex-general.ts). Without it
      // the fingerprint has the shape older versions recorded.
      part = !legacy && existsSync(codexGeneralPath(ctx)) ? { mcp: config.mcp_servers ?? null, model: config.model ?? null } : (config.mcp_servers ?? null);
    } else if (path === f.localSettings) {
      part = localOffFrom(JSON.parse(text));
    } else if (path === f.mcpJson) {
      part = (JSON.parse(text) as Json).mcpServers ?? null;
    } else {
      return null;
    }
  } catch {
    part = { unreadable: text };
  }
  return createHash("sha256").update(stable(part)).digest("hex");
}

/**
 * True if Kitroom wrote `path` and the file (`text`, null = gone) was changed
 * outside Kitroom since. Shared files count only when the managed part changed;
 * without a recorded fingerprint (written by an older Kitroom) they do not count.
 */
export function editedOutside(
  ctx: PathContext,
  state: { managed: Record<string, string>; parts: Record<string, string> },
  path: string,
  text: string | null,
): boolean {
  const written = state.managed[path];
  if (written === undefined) return false;
  if (text === null) return true;
  if (createHash("sha256").update(text).digest("hex") === written) return false;
  const parts = managedPartsHash(ctx, path, text);
  if (parts === null) return true;
  const recorded = state.parts[path];
  if (recorded === undefined || recorded === parts) return false;
  // Recorded before Kitroom managed config.toml's model: compare the MCP part only.
  return recorded !== managedPartsHash(ctx, path, text, true);
}

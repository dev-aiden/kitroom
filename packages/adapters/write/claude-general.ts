// General Claude Code settings.json values managed by Kitroom:
//
//   ~/.kitroom/source/claude-settings.json   { model, effortLevel, outputStyle, defaultMode, additionalDirectories, env, statusLine }   (mode 0600)
//
// Only these keys are managed. `statusLine` is the one key that runs a command:
// the preview lists a new or changed command (like hooks). Other keys that run
// commands (apiKeyHelper, awsAuthRefresh, ...) and every other setting are left
// as they are. `env` may hold secrets: it is
// masked before reaching the renderer, and a masked value sent back keeps the
// stored one (same as MCP servers).
import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
  CLAUDE_EFFORT_LEVELS,
  CLAUDE_PERMISSION_MODES,
  isModelEnv,
  MASK,
  USER_ONLY_PERMISSION_MODES,
  type ClaudePermissionMode,
  type ClaudeStatusLine,
  type ManagedClaudeSettings,
} from "@kitroom/model";
import { Reader } from "../shared/read-utils";
import type { PathContext } from "../types";
import { claudeSettingsPath } from "./permissions";
import { forgePaths, writeFileAtomic } from "./store";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function generalPath(ctx: PathContext): string {
  return join(forgePaths(ctx).source, "claude-settings.json");
}

const STATUS_LINE_KEYS = ["type", "command", "padding", "refreshInterval", "hideVimModeIndicator"];

/**
 * A settings.json `statusLine` Kitroom can show and write back exactly. Other
 * shapes (other types, unknown fields) give undefined and are left untouched.
 */
export function statusLineFrom(v: unknown): ClaudeStatusLine | undefined {
  if (!isObject(v) || v.type !== "command" || typeof v.command !== "string" || !v.command.trim()) return undefined;
  if (Object.keys(v).some((k) => !STATUS_LINE_KEYS.includes(k))) return undefined;
  if (v.padding !== undefined && !(Number.isInteger(v.padding) && (v.padding as number) >= 0)) return undefined;
  if (v.refreshInterval !== undefined && !(typeof v.refreshInterval === "number" && v.refreshInterval >= 1)) return undefined;
  if (v.hideVimModeIndicator !== undefined && typeof v.hideVimModeIndicator !== "boolean") return undefined;
  const { type: _type, ...rest } = v;
  return rest as unknown as ClaudeStatusLine;
}

/** The settings.json form of a status line. */
export const statusLineJson = (s: ClaudeStatusLine) => ({ type: "command", ...s });

/** Values of the managed keys found in a settings.json object. Unexpected shapes are left out (and kept untouched). */
export function generalFrom(settings: Json): ManagedClaudeSettings {
  const perms = isObject(settings.permissions) ? settings.permissions : {};
  const out: ManagedClaudeSettings = {};
  if (typeof settings.model === "string") out.model = settings.model;
  if (typeof settings.outputStyle === "string") out.outputStyle = settings.outputStyle;
  if ((CLAUDE_EFFORT_LEVELS as readonly unknown[]).includes(settings.effortLevel)) out.effortLevel = settings.effortLevel as ManagedClaudeSettings["effortLevel"];
  if ((CLAUDE_PERMISSION_MODES as readonly unknown[]).includes(perms.defaultMode)) out.defaultMode = perms.defaultMode as ClaudePermissionMode;
  const dirs = perms.additionalDirectories;
  if (Array.isArray(dirs) && dirs.every((d) => typeof d === "string")) out.additionalDirectories = dirs as string[];
  if (isObject(settings.env) && Object.values(settings.env).every((v) => typeof v === "string")) out.env = settings.env as Record<string, string>;
  const statusLine = statusLineFrom(settings.statusLine);
  if (statusLine) out.statusLine = statusLine;
  return out;
}

export async function readStoredGeneral(ctx: PathContext): Promise<ManagedClaudeSettings | null> {
  const r = new Reader();
  const data = await r.json(generalPath(ctx));
  return isObject(data) ? generalFrom({
        ...data,
        permissions: { defaultMode: data.defaultMode, additionalDirectories: data.additionalDirectories },
        statusLine: isObject(data.statusLine) ? statusLineJson(data.statusLine as unknown as ClaudeStatusLine) : undefined,
      }) : null;
}

async function writeStoredGeneral(ctx: PathContext, s: ManagedClaudeSettings): Promise<void> {
  await writeFileAtomic(generalPath(ctx), `${JSON.stringify(s, null, 2)}\n`, 0o600);
}

export function maskGeneral(s: ManagedClaudeSettings): ManagedClaudeSettings {
  return s.env ? { ...s, env: Object.fromEntries(Object.entries(s.env).map(([k, v]) => [k, isModelEnv(k) ? v : MASK])) } : s;
}

export async function readManagedGeneral(ctx: PathContext): Promise<ManagedClaudeSettings | null> {
  const s = await readStoredGeneral(ctx);
  return s && maskGeneral(s);
}

/** Validates and stores. Masked env values sent back unchanged keep the stored value. */
export async function saveManagedGeneral(ctx: PathContext, input: ManagedClaudeSettings): Promise<ManagedClaudeSettings> {
  const stored = (await readStoredGeneral(ctx)) ?? {};
  const out: ManagedClaudeSettings = {};
  const model = typeof input.model === "string" ? input.model.trim() : "";
  if (model) out.model = model;
  const outputStyle = typeof input.outputStyle === "string" ? input.outputStyle.trim() : "";
  if (outputStyle) out.outputStyle = outputStyle;
  if (input.effortLevel !== undefined) {
    if (!(CLAUDE_EFFORT_LEVELS as readonly unknown[]).includes(input.effortLevel)) throw new Error(`Unknown effort level: ${String(input.effortLevel)}`);
    out.effortLevel = input.effortLevel;
  }
  if (input.defaultMode !== undefined) {
    if (!(CLAUDE_PERMISSION_MODES as readonly unknown[]).includes(input.defaultMode)) throw new Error(`Unknown permission mode: ${String(input.defaultMode)}`);
    if (ctx.project && USER_ONLY_PERMISSION_MODES.includes(input.defaultMode)) {
      throw new Error(`Claude Code ignores "${input.defaultMode}" in project settings. Set it globally instead.`);
    }
    out.defaultMode = input.defaultMode;
  }
  if (input.additionalDirectories !== undefined) {
    if (!Array.isArray(input.additionalDirectories)) throw new Error("additionalDirectories must be a list");
    const dirs = [...new Set(input.additionalDirectories.map((d) => String(d).trim()).filter(Boolean))];
    if (dirs.length) out.additionalDirectories = dirs;
  }
  if (input.env !== undefined) {
    if (!isObject(input.env)) throw new Error("env must be an object");
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.env)) {
      const name = k.trim();
      if (!ENV_NAME.test(name)) throw new Error(`"${k}" is not a valid environment variable name.`);
      if (typeof v !== "string") throw new Error(`Value of ${name} must be text.`);
      if (v === MASK) {
        if (stored.env?.[name] === undefined) throw new Error(`Enter a value for ${name}.`);
        env[name] = stored.env[name]!;
      } else env[name] = v;
    }
    if (Object.keys(env).length) out.env = env;
  }
  if (input.statusLine !== undefined && input.statusLine !== null) {
    const sl = input.statusLine as unknown;
    if (!isObject(sl)) throw new Error("statusLine must be an object");
    const command = typeof sl.command === "string" ? sl.command.trim() : "";
    if (command) {
      const line: ClaudeStatusLine = { command };
      if (sl.padding !== undefined && sl.padding !== null) {
        if (!(Number.isInteger(sl.padding) && (sl.padding as number) >= 0)) throw new Error("Status line padding must be a whole number of 0 or more.");
        line.padding = sl.padding as number;
      }
      if (sl.refreshInterval !== undefined && sl.refreshInterval !== null) {
        if (!(typeof sl.refreshInterval === "number" && Number.isFinite(sl.refreshInterval) && sl.refreshInterval >= 1)) {
          throw new Error("Status line refresh interval must be 1 second or more.");
        }
        line.refreshInterval = sl.refreshInterval;
      }
      if (sl.hideVimModeIndicator !== undefined && sl.hideVimModeIndicator !== null) {
        if (typeof sl.hideVimModeIndicator !== "boolean") throw new Error("hideVimModeIndicator must be true or false");
        line.hideVimModeIndicator = sl.hideVimModeIndicator;
      }
      out.statusLine = line;
    }
  }
  await writeStoredGeneral(ctx, out);
  return maskGeneral(out);
}

export async function unmanageGeneral(ctx: PathContext): Promise<void> {
  await rm(generalPath(ctx), { force: true });
}

/** Starts managing the general keys with the scope's current settings.json values. */
export async function importGeneral(ctx: PathContext): Promise<ManagedClaudeSettings> {
  const existing = await readStoredGeneral(ctx);
  if (existing) return maskGeneral(existing);
  const r = new Reader();
  const path = claudeSettingsPath(ctx);
  const settings = await r.json(path);
  if (r.issues.length) throw new Error(`Could not read ${path}: ${r.issues[0]!.message}`);
  const found = generalFrom(isObject(settings) ? settings : {});
  await writeStoredGeneral(ctx, found);
  return maskGeneral(found);
}

/** Env values written as-is (not ${VAR} references), for the project-file warning. */
export function literalEnvNames(env: Record<string, string> | undefined): string[] {
  return Object.entries(env ?? {})
    .filter(([k, v]) => !isModelEnv(k) && v.trim() !== "" && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(v.trim()))
    .map(([k]) => k)
    .sort();
}

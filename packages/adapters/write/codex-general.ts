// General Codex config.toml values managed by Kitroom:
//
//   ~/.kitroom/source/codex-settings.json   { model, mcpOff }
//
// The top-level `model` key is managed, and in a project the servers it turns
// off (#10): `[mcp_servers.<name>]` tables holding only `enabled = false`, which
// Codex merges over the global server of that name (checked with Codex 0.177:
// `codex mcp list` shows it disabled in the project, and only once the project
// is trusted). config.toml is shared with the
// user and with Kitroom's MCP output, so the key is changed as text: the one
// `model = ...` line is replaced, added or removed, and every other line
// (other keys, tables, comments, formatting) stays as it is. The result is
// parsed again and must equal the old file with only `model` changed;
// otherwise nothing is written.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse as parseToml } from "smol-toml";
import type { ManagedCodexSettings } from "@kitroom/model";
import { codexPaths } from "../codex/paths";
import type { PathContext } from "../types";
import { forgePaths, writeFileAtomic } from "./store";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);

export function codexGeneralPath(ctx: PathContext): string {
  return join(forgePaths(ctx).source, "codex-settings.json");
}

export function codexConfigPath(ctx: PathContext): string {
  return codexPaths(ctx)[ctx.project ? "project" : "global"].config;
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** `[mcp_servers.<name>]` tables that hold nothing but `enabled = false`. */
export function offServersIn(config: Json): string[] {
  const servers = isObject(config.mcp_servers) ? config.mcp_servers : {};
  return Object.entries(servers)
    .filter(([, v]) => isObject(v) && Object.keys(v).length === 1 && v.enabled === false)
    .map(([k]) => k)
    .sort();
}

/** The managed values found in a parsed config.toml. Other shapes are left out (and kept). */
export function codexGeneralFrom(config: Json, project = false): ManagedCodexSettings {
  const out: ManagedCodexSettings = typeof config.model === "string" ? { model: config.model } : {};
  if (project) {
    const off = offServersIn(config);
    if (off.length) out.mcpOff = off;
  }
  return out;
}

export async function readCodexGeneral(ctx: PathContext): Promise<ManagedCodexSettings | null> {
  const text = await readText(codexGeneralPath(ctx));
  if (text === null) return null;
  const data = JSON.parse(text) as unknown;
  if (!isObject(data)) return {};
  const out = codexGeneralFrom(data);
  if (ctx.project && Array.isArray(data.mcpOff)) {
    const off = data.mcpOff.filter((n): n is string => typeof n === "string" && SERVER_NAME.test(n));
    if (off.length) out.mcpOff = [...new Set(off)].sort();
  }
  return out;
}

/** Server names Kitroom writes as a bare or quoted TOML key. */
export const SERVER_NAME = /^[A-Za-z0-9_.-]{1,100}$/;

function cleanOff(ctx: PathContext, v: unknown): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw new Error("mcpOff must be a list");
  if (v.length && !ctx.project) throw new Error("Turning off a server applies to one project. In the global scope, remove the server instead.");
  for (const n of v) if (typeof n !== "string" || !SERVER_NAME.test(n)) throw new Error(`"${String(n)}" is not an MCP server name Kitroom can turn off.`);
  const off = [...new Set(v as string[])].sort();
  return off.length ? off : undefined;
}

function cleanModel(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error("model must be text");
  const model = v.trim();
  if (!model) return undefined;
  if (model.length > 200 || /[\u0000-\u001f\u007f]/.test(model)) throw new Error("Enter a model name on one line.");
  return model;
}

/** Stores the values. A missing `mcpOff` keeps the stored list (the Codex settings screen sends only the model). */
export async function saveCodexGeneral(ctx: PathContext, input: ManagedCodexSettings): Promise<ManagedCodexSettings> {
  const model = cleanModel(input.model);
  const out: ManagedCodexSettings = model ? { model } : {};
  const off = "mcpOff" in input ? cleanOff(ctx, input.mcpOff) : (await readCodexGeneral(ctx))?.mcpOff;
  if (off) out.mcpOff = off;
  await writeFileAtomic(codexGeneralPath(ctx), `${JSON.stringify(out, null, 2)}\n`, 0o600);
  return out;
}

export async function unmanageCodexGeneral(ctx: PathContext): Promise<void> {
  await rm(codexGeneralPath(ctx), { force: true });
}

/** Starts managing with the scope's current config.toml values. */
export async function importCodexGeneral(ctx: PathContext): Promise<ManagedCodexSettings> {
  const existing = await readCodexGeneral(ctx);
  if (existing) return existing;
  const path = codexConfigPath(ctx);
  const text = await readText(path);
  let config: Json = {};
  if (text !== null) {
    try {
      config = parseToml(text) as Json;
    } catch (e) {
      throw new Error(`Could not read ${path}: ${(e as Error).message}`);
    }
  }
  return saveCodexGeneral(ctx, { mcpOff: undefined, ...codexGeneralFrom(config, Boolean(ctx.project)) });
}

const HEADER = /^\s*\[/;
const MODEL_LINE = /^\s*(model|"model"|'model')\s*=/;
/** A one-line string value with an optional trailing comment, so the comment can be kept. */
const MODEL_VALUE = /^(\s*(?:model|"model"|'model')\s*=\s*)("(?:[^"\\]|\\.)*"|'[^']*')(\s*#.*)?$/;
const MULTILINE_OPEN = /("""|''')/g;

/**
 * Index of the first table header line, and which lines before it are real
 * top-level lines (not inside a multi-line string).
 */
function topLevel(lines: string[]): { end: number; inString: boolean[] } {
  let open: string | null = null;
  const inString: boolean[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    inString.push(open !== null);
    if (open === null && HEADER.test(line)) return { end: i, inString };
    for (const m of line.matchAll(MULTILINE_OPEN)) {
      if (open === null) open = m[1]!;
      else if (open === m[1]) open = null;
    }
  }
  return { end: lines.length, inString };
}

/**
 * config.toml text with the top-level `model` set (or removed when undefined),
 * changing nothing else. Returns the text unchanged when the value is already
 * right. Throws when the file cannot be read or changed safely.
 */
export function setCodexModel(text: string | null, model: string | undefined): string {
  const src = text ?? "";
  let before: Json;
  try {
    before = parseToml(src) as Json;
  } catch (e) {
    throw new Error(`Codex config.toml is not valid TOML, so Kitroom will not change it: ${(e as Error).message}`);
  }
  if (before.model === model) return src;
  if (before.model !== undefined && typeof before.model !== "string") {
    throw new Error("Codex config.toml has a model value that is not text. Fix it by hand first.");
  }

  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const lines = src.length ? src.split(/\r?\n/) : [];
  // A trailing newline leaves an empty last element; keep it as the file's ending.
  const ending = lines.length && lines[lines.length - 1] === "" ? lines.pop()! : null;
  const { end, inString } = topLevel(lines);
  const at = lines.slice(0, end).findIndex((l, i) => !inString[i] && MODEL_LINE.test(l));
  const line = model === undefined ? null : `model = ${JSON.stringify(model)}`;

  if (at >= 0) {
    if (line === null) lines.splice(at, 1);
    else {
      const m = MODEL_VALUE.exec(lines[at]!);
      // Keep the key's spelling and a trailing comment; otherwise rewrite the whole line.
      lines[at] = m ? `${m[1]}${JSON.stringify(model)}${m[3] ?? ""}` : `${/^\s*/.exec(lines[at]!)![0]}${line}`;
    }
  } else if (line !== null) {
    // After the last top-level line (before blank lines that lead into the first table).
    let insert = end;
    while (insert > 0 && lines[insert - 1]!.trim() === "") insert--;
    lines.splice(insert, 0, line);
    if (insert === 0 && lines.length > 1 && lines[1]!.trim() !== "") lines.splice(1, 0, "");
  }

  let out = lines.join(eol);
  if (ending !== null || lines.length) out += eol;
  if (text === null && out.trim() === "") return src;

  let after: Json;
  try {
    after = parseToml(out) as Json;
  } catch {
    throw new Error("Kitroom could not change the model in Codex config.toml safely. Change it by hand.");
  }
  const expected = { ...before };
  if (model === undefined) delete expected.model;
  else expected.model = model;
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(after)), JSON.parse(JSON.stringify(expected)))) {
    throw new Error("Kitroom could not change the model in Codex config.toml safely. Change it by hand.");
  }
  return out;
}

const tomlKey = (name: string) => (/^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name));

/**
 * config.toml text where the "off" tables (`[mcp_servers.<name>]` with only
 * `enabled = false`) are exactly `names`: missing ones are added at the end,
 * others removed. A server the file defines is never touched, so a name it
 * defines is left as it is. Checked by parsing again, like `setCodexModel`.
 */
export function setCodexMcpOff(text: string | null, names: readonly string[]): string {
  const src = text ?? "";
  let before: Json;
  try {
    before = parseToml(src) as Json;
  } catch (e) {
    throw new Error(`Codex config.toml is not valid TOML, so Kitroom will not change it: ${(e as Error).message}`);
  }
  const servers = isObject(before.mcp_servers) ? before.mcp_servers : {};
  const present = new Set(offServersIn(before));
  const want = names.filter((n) => !(n in servers));
  const remove = [...present].filter((n) => !names.includes(n));
  if (!want.length && !remove.length) return src;

  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  let lines = src.length ? src.split(/\r?\n/) : [];
  if (lines.length && lines[lines.length - 1] === "") lines.pop();

  if (remove.length) {
    const headers = new Map(remove.map((n) => [`[mcp_servers.${tomlKey(n)}]`, n]));
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (headers.has(line.trim())) {
        let j = i + 1;
        while (j < lines.length && !/^\s*\[/.test(lines[j]!)) j++;
        const body = lines.slice(i + 1, j).filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));
        if (body.length === 1 && /^\s*enabled\s*=\s*false\s*$/.test(body[0]!)) {
          while (out.length && out[out.length - 1]!.trim() === "") out.pop();
          if (out.length) out.push("");
          i = j - 1;
          continue;
        }
      }
      out.push(line);
    }
    while (out.length && out[out.length - 1]!.trim() === "") out.pop();
    lines = out;
  }
  for (const n of want) {
    if (lines.length) lines.push("");
    lines.push(`[mcp_servers.${tomlKey(n)}]`, "enabled = false");
  }

  const out = lines.length ? lines.join(eol) + eol : "";
  let after: Json;
  try {
    after = parseToml(out) as Json;
  } catch {
    throw new Error("Kitroom could not turn MCP servers off in Codex config.toml safely. Change it by hand.");
  }
  const expected: Json = JSON.parse(JSON.stringify(before));
  const exServers: Json = isObject(expected.mcp_servers) ? (expected.mcp_servers as Json) : {};
  for (const n of remove) delete exServers[n];
  for (const n of want) exServers[n] = { enabled: false };
  if (Object.keys(exServers).length) expected.mcp_servers = exServers;
  else delete expected.mcp_servers;
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(after)), expected)) {
    throw new Error("Kitroom could not turn MCP servers off in Codex config.toml safely. Change it by hand.");
  }
  return out;
}

/** Both managed parts of config.toml: the model line, then the "off" tables (project only). */
export function applyCodexGeneral(ctx: PathContext, text: string | null, g: ManagedCodexSettings): string {
  const withModel = setCodexModel(text, g.model);
  return ctx.project ? setCodexMcpOff(text === null && withModel === "" ? null : withModel, g.mcpOff ?? []) : withModel;
}

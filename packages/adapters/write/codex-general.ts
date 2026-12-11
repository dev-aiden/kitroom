// General Codex config.toml values managed by Kitroom:
//
//   ~/.kitroom/source/codex-settings.json   { model }
//
// Only the top-level `model` key is managed. config.toml is shared with the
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

/** The managed values found in a parsed config.toml. Other shapes are left out (and kept). */
export function codexGeneralFrom(config: Json): ManagedCodexSettings {
  return typeof config.model === "string" ? { model: config.model } : {};
}

export async function readCodexGeneral(ctx: PathContext): Promise<ManagedCodexSettings | null> {
  const text = await readText(codexGeneralPath(ctx));
  if (text === null) return null;
  const data = JSON.parse(text) as unknown;
  return isObject(data) ? codexGeneralFrom(data) : {};
}

function cleanModel(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error("model must be text");
  const model = v.trim();
  if (!model) return undefined;
  if (model.length > 200 || /[\u0000-\u001f\u007f]/.test(model)) throw new Error("Enter a model name on one line.");
  return model;
}

export async function saveCodexGeneral(ctx: PathContext, input: ManagedCodexSettings): Promise<ManagedCodexSettings> {
  const model = cleanModel(input.model);
  const out: ManagedCodexSettings = model ? { model } : {};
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
  return saveCodexGeneral(ctx, codexGeneralFrom(config));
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

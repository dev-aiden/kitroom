// Claude Code output styles, managed by Kitroom:
//
//   ~/.kitroom/source/claude-output-styles/<id>.md   the style file, as is
//
// Written to `~/.claude/output-styles/<id>.md` (global) or `.claude/output-styles/<id>.md`
// (project). Not converted by rulesync (it has no Claude Code output styles): the
// file is Claude Code's own format, so Kitroom stores and writes it exactly. When
// the app saves a style whose fields did not change, the stored text is kept.
// Claude Code only. Which style is used is `outputStyle` in the general settings.
import { lstat, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { MANAGED_NAME, type ManagedOutputStyle } from "@kitroom/model";
import { claudePaths } from "../claude/paths";
import type { PathContext } from "../types";
import { forgePaths, writeFileAtomic } from "./store";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n?---\r?\n?([\s\S]*)$/;
const MAX_FILES = 200;
const MAX_BYTES = 1024 * 1024;

export function outputStylesSource(ctx: PathContext): string {
  return join(forgePaths(ctx).source, "claude-output-styles");
}

/** Where Claude Code reads the scope's style files. */
export function outputStylesDir(ctx: PathContext): string {
  return ctx.project ? claudePaths(ctx).project.outputStylesDir : claudePaths(ctx).global.outputStylesDir;
}

/** Parses a style file. Frontmatter is optional. Throws if it is not readable YAML. */
export function parseOutputStyle(id: string, text: string): ManagedOutputStyle {
  const m = FRONTMATTER.exec(text);
  let data: Json = {};
  let body = text;
  if (m) {
    const parsed = m[1]!.trim() ? (parseYaml(m[1]!) as unknown) : {};
    if (parsed !== null && !isObject(parsed)) throw new Error("frontmatter is not a list of keys");
    data = parsed ?? {};
    body = m[2]!;
  }
  const { name, description, "keep-coding-instructions": keep, ...rest } = data;
  const extra: Json = { ...rest };
  // Values the form cannot show stay in extra, exactly as written.
  if (name !== undefined && typeof name !== "string") extra.name = name;
  if (description !== undefined && typeof description !== "string") extra.description = description;
  if (keep !== undefined && typeof keep !== "boolean") extra["keep-coding-instructions"] = keep;
  return {
    id,
    ...(typeof name === "string" && name.trim() ? { name } : {}),
    ...(typeof description === "string" && description.trim() ? { description } : {}),
    keepCodingInstructions: keep === true,
    body: body.replace(/\r\n/g, "\n").replace(/^\n+/, ""),
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

const comparable = (s: ManagedOutputStyle) => ({
  name: s.name?.trim() || undefined,
  description: s.description?.trim() || undefined,
  keep: s.keepCodingInstructions,
  body: s.body.replace(/\r\n/g, "\n").trim(),
  extra: s.extra ?? {},
});

/** The file text for a style. Keeps `stored` when the style means the same. */
export function renderOutputStyle(style: ManagedOutputStyle, stored?: string): string {
  if (stored !== undefined) {
    try {
      if (isDeepStrictEqual(comparable(parseOutputStyle(style.id, stored)), comparable(style))) return stored;
    } catch {
      // unreadable stored text: write the new one
    }
  }
  const data: Json = {
    ...(style.name?.trim() ? { name: style.name.trim() } : {}),
    ...(style.description?.trim() ? { description: style.description.trim() } : {}),
    ...(style.keepCodingInstructions ? { "keep-coding-instructions": true } : {}),
    ...(style.extra ?? {}),
  };
  const body = `${style.body.replace(/\r\n/g, "\n").trim()}\n`;
  return Object.keys(data).length ? `---\n${stringifyYaml(data, { lineWidth: 0 })}---\n\n${body}` : body;
}

const fileOf = (dir: string, id: string) => join(dir, `${id}.md`);

/** Stored style texts by id, or null when Kitroom does not manage output styles. */
export async function readStoredOutputStyles(ctx: PathContext): Promise<Map<string, string> | null> {
  const dir = outputStylesSource(ctx);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  const out = new Map<string, string>();
  for (const f of names.sort()) {
    if (extname(f) !== ".md" || !MANAGED_NAME.test(basename(f, ".md"))) continue;
    out.set(basename(f, ".md"), await readFile(join(dir, f), "utf8"));
  }
  return out;
}

export async function listOutputStyles(ctx: PathContext): Promise<ManagedOutputStyle[] | null> {
  const stored = await readStoredOutputStyles(ctx);
  if (!stored) return null;
  const out: ManagedOutputStyle[] = [];
  for (const [id, text] of stored) {
    try {
      out.push(parseOutputStyle(id, text));
    } catch {
      // A stored file edited by hand into unreadable YAML: not shown, still written as is.
    }
  }
  return out;
}

/**
 * Saves one style. `previousId` renames it. Extra frontmatter always comes from
 * the stored file, never from the renderer.
 */
export async function saveOutputStyle(ctx: PathContext, style: ManagedOutputStyle, previousId?: string): Promise<ManagedOutputStyle[]> {
  const stored = (await readStoredOutputStyles(ctx)) ?? new Map<string, string>();
  const id = typeof style.id === "string" ? style.id.trim() : "";
  if (!MANAGED_NAME.test(id)) throw new Error(`"${id}" cannot be a file name. Use letters, numbers, - and _.`);
  if (typeof style.body !== "string" || !style.body.trim()) throw new Error("Write the instructions for this style.");
  const from = previousId && stored.has(previousId) ? previousId : stored.has(id) ? id : undefined;
  if (id !== from && stored.has(id)) throw new Error(`An output style named ${id} already exists.`);
  const before = from === undefined ? undefined : stored.get(from);
  let extra: Json | undefined;
  if (before !== undefined) {
    try {
      extra = parseOutputStyle(id, before).extra;
    } catch {
      extra = undefined;
    }
  }
  const clean: ManagedOutputStyle = {
    id,
    name: typeof style.name === "string" ? style.name : undefined,
    description: typeof style.description === "string" ? style.description : undefined,
    keepCodingInstructions: style.keepCodingInstructions === true,
    body: style.body,
    ...(extra ? { extra } : {}),
  };
  const text = renderOutputStyle(clean, from === id ? before : undefined);
  const dir = outputStylesSource(ctx);
  await writeFileAtomic(fileOf(dir, id), text);
  if (from !== undefined && from !== id) await rm(fileOf(dir, from), { force: true });
  return (await listOutputStyles(ctx)) ?? [];
}

export async function deleteOutputStyle(ctx: PathContext, id: string): Promise<ManagedOutputStyle[]> {
  if (!MANAGED_NAME.test(id)) throw new Error(`invalid output style: ${id}`);
  await rm(fileOf(outputStylesSource(ctx), id), { force: true });
  return (await listOutputStyles(ctx)) ?? [];
}

/** Stops managing. The style files Claude Code reads stay as they are. */
export async function unmanageOutputStyles(ctx: PathContext): Promise<void> {
  await rm(outputStylesSource(ctx), { recursive: true, force: true });
}

export interface OutputStyleImportResult {
  added: string[];
  skipped: { name: string; reason: "bad-name" | "unreadable" | "not-a-file" | "too-large" }[];
}

/** Starts managing the scope's output style files, copied exactly as they are. */
export async function importOutputStyles(ctx: PathContext): Promise<OutputStyleImportResult> {
  const dir = outputStylesSource(ctx);
  const existing = (await readStoredOutputStyles(ctx)) ?? new Map<string, string>();
  await mkdir(dir, { recursive: true });
  const result: OutputStyleImportResult = { added: [], skipped: [] };
  const real = outputStylesDir(ctx);
  let names: string[] = [];
  try {
    names = (await readdir(real)).filter((f) => extname(f) === ".md").sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  for (const f of names.slice(0, MAX_FILES)) {
    const id = basename(f, ".md");
    if (existing.has(id)) continue;
    if (!MANAGED_NAME.test(id)) {
      result.skipped.push({ name: f, reason: "bad-name" });
      continue;
    }
    const st = await lstat(join(real, f));
    if (!st.isFile()) {
      result.skipped.push({ name: f, reason: "not-a-file" });
      continue;
    }
    if (st.size > MAX_BYTES) {
      result.skipped.push({ name: f, reason: "too-large" });
      continue;
    }
    const text = await readFile(join(real, f), "utf8");
    try {
      parseOutputStyle(id, text);
    } catch {
      result.skipped.push({ name: f, reason: "unreadable" });
      continue;
    }
    await writeFileAtomic(fileOf(dir, id), text);
    result.added.push(id);
  }
  for (const f of names.slice(MAX_FILES)) result.skipped.push({ name: f, reason: "too-large" });
  return result;
}

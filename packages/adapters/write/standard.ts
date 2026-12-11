// A standard (#30, #31): a settings bundle the user follows as the base of one
// scope, with their own settings on top. Typical use: a team shares a bundle on
// its own wiki or git; each person adopts it and keeps their changes.
//
// The standard is a copy of the bundle kept next to the scope (`standard/
// standard.json`, user-only). Nothing about it reaches the tools by itself:
// adopting or updating goes through the bundle import (originals only), and the
// tools change on the next "Preview & apply".
//
// Layering rules when a (new version of the) standard is adopted:
// - an item the scope does not have is added, unless the previous standard had
//   it and the user removed it;
// - an item still exactly as the previous standard had it follows the new
//   standard; an item the user changed stays theirs;
// - merged kinds (permissions, hooks, general, keybindings) only gain the
//   standard's new values; where both set a value, the user's wins.
//
// The comparison with the standard is also the "differences from the standard"
// report: each item is the same as the standard, changed by the user, missing,
// or (merged kinds) missing some of the standard's values.
import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PathContext } from "../types";
import { buildBundle, bundleCandidates, type BundleItemKind, type BundleItemRef, type KitroomBundle } from "./bundle";
import { choiceKey, commitBundleImport, parseBundle, planBundleImport, type BundleChoices, type BundleImportItem } from "./bundle-import";
import { readManagedMcp } from "./config-store";
import { bundleAsText, pushGitBundle, sameBundle, type GitRunner } from "./standard-git";
import { forgePaths, writeFileAtomic } from "./store";

/** Where the standard came from. */
export type StandardSource = { kind: "file" } | { kind: "git"; url: string; path: string; ref?: string; commit?: string };

export interface StandardInfo {
  name: string;
  description?: string;
  /** When the bundle was made. */
  createdAt: string;
  /** When it was adopted (or last updated) here. */
  setAt: string;
  source: StandardSource;
}

/**
 * same: as in the standard. changed: the user's version differs (it stays theirs).
 * missing: in the standard, not here. partial: a merged kind lacking some of the standard's values.
 */
export type StandardStatus = "same" | "changed" | "missing" | "partial";

export interface StandardReportItem extends BundleItemRef {
  status: StandardStatus;
  merged: boolean;
  /** Display text with secrets hidden: this scope now, and with the standard's values taken. */
  mine: string | null;
  standard: string | null;
  error?: string;
}

export interface StandardReport {
  info: StandardInfo;
  items: StandardReportItem[];
  /** Items of this scope the standard does not have. */
  own: BundleItemRef[];
}

/** Where an item came from, for marks in the lists. Items not listed are the user's own. */
export type StandardOrigin = "standard" | "changed";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);

const standardFile = (ctx: PathContext) => join(forgePaths(ctx).scopeRoot, "standard", "standard.json");

function asSource(v: unknown): StandardSource {
  if (isObject(v) && v.kind === "git" && typeof v.url === "string" && typeof v.path === "string") {
    return {
      kind: "git",
      url: v.url,
      path: v.path,
      ...(typeof v.ref === "string" && v.ref ? { ref: v.ref } : {}),
      ...(typeof v.commit === "string" && /^[0-9a-f]{7,64}$/.test(v.commit) ? { commit: v.commit } : {}),
    };
  }
  return { kind: "file" };
}

/** The standard of this scope, or null. A damaged file reads as no standard. */
export async function readStandard(ctx: PathContext): Promise<{ info: StandardInfo; bundle: KitroomBundle } | null> {
  const text = await readFile(standardFile(ctx), "utf8").catch(() => null);
  if (text === null) return null;
  try {
    const data = JSON.parse(text) as Json;
    const bundle = parseBundle(JSON.stringify(data.bundle));
    return {
      bundle,
      info: {
        name: bundle.name,
        ...(bundle.description ? { description: bundle.description } : {}),
        createdAt: bundle.createdAt,
        setAt: typeof data.setAt === "string" ? data.setAt : "",
        source: asSource(data.source),
      },
    };
  } catch {
    return null;
  }
}

export async function standardInfo(ctx: PathContext): Promise<StandardInfo | null> {
  return (await readStandard(ctx))?.info ?? null;
}

/** Keeps the bundle as this scope's standard (after its items were imported). */
export async function saveStandard(ctx: PathContext, bundle: KitroomBundle, source: StandardSource): Promise<void> {
  const path = standardFile(ctx);
  await mkdir(dirname(path), { recursive: true });
  await writeFileAtomic(path, `${JSON.stringify({ setAt: new Date().toISOString(), source, bundle }, null, 2)}\n`, 0o600);
}

/** Stops following the standard. The items stay as they are. */
export async function clearStandard(ctx: PathContext): Promise<void> {
  await rm(dirname(standardFile(ctx)), { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// comparing

const REF = /\$\{[A-Za-z_][A-Za-z0-9_]*\}/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A string with ${VAR} references as a pattern; the groups are the variables in order. */
function pattern(s: string): { re: RegExp; vars: string[] } | null {
  const vars = [...s.matchAll(REF)].map((m) => m[0].slice(2, -1));
  if (!vars.length) return null;
  return { re: new RegExp(`^${s.split(REF).map(escape).join("([\\s\\S]*)")}$`), vars };
}

/**
 * Whether `mine` is `standard` with its ${VAR} references filled in (or left as they are).
 * Collects the filled values into `values` when given.
 */
function fills(mine: unknown, standard: unknown, values?: Record<string, string>): boolean {
  if (typeof standard === "string") {
    if (typeof mine !== "string") return false;
    if (mine === standard) return true;
    const p = pattern(standard);
    const m = p ? p.re.exec(mine) : null;
    if (!p || !m) return false;
    p.vars.forEach((v, n) => {
      const value = m[n + 1]!;
      if (values && value && value !== `\${${v}}`) values[v] = value;
    });
    return true;
  }
  if (Array.isArray(standard)) return Array.isArray(mine) && mine.length === standard.length && standard.every((x, n) => fills(mine[n], x, values));
  if (isObject(standard)) {
    if (!isObject(mine)) return false;
    const keys = Object.keys(standard);
    return keys.length === Object.keys(mine).length && keys.every((k) => k in mine && fills(mine[k], standard[k], values));
  }
  return mine === standard;
}

/** Servers of a bundle, read the way Kitroom reads its own list. */
async function bundleServers(ctx: PathContext, bundle: KitroomBundle) {
  const text = bundle.files["mcp.jsonc"];
  if (text === undefined) return [];
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const tmp = await mkdtemp(join(tmpdir(), "kitroom-standard-"));
  try {
    const bctx = { ...ctx, env: { ...ctx.env, KITROOM_HOME: tmp } };
    const source = forgePaths(bctx).source;
    await mkdir(source, { recursive: true });
    await writeFile(join(source, "mcp.jsonc"), text);
    return (await readManagedMcp(bctx).catch(() => null)) ?? [];
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Compares this scope with a bundle taken as the standard. */
async function compare(ctx: PathContext, bundle: KitroomBundle): Promise<StandardReportItem[]> {
  const first = await planBundleImport(ctx, bundle, {});
  const all: BundleChoices = Object.fromEntries(first.items.map((i) => [choiceKey(i), { include: true, overwrite: true }]));
  const plan = await planBundleImport(ctx, bundle, all);
  const mine = (await readManagedMcp(ctx).catch(() => null)) ?? [];
  const theirs = await bundleServers(ctx, bundle);
  return plan.items
    .filter((i) => !i.unavailable)
    .map((i: BundleImportItem): StandardReportItem => {
      let status: StandardStatus = i.status === "new" ? "missing" : i.status === "adds" ? "partial" : i.conflict ? "changed" : "same";
      // A server whose ${VAR} references were filled in on import is still the standard's.
      if (i.kind === "mcp" && status === "changed") {
        const m = mine.find((s) => s.name === i.id);
        const s = theirs.find((x) => x.name === i.id);
        if (m && s && fills(m, s)) status = "same";
      }
      return {
        kind: i.kind,
        id: i.id,
        status,
        merged: i.merged,
        mine: i.before,
        standard: i.after,
        ...(i.error ? { error: i.error } : {}),
      };
    });
}

/** Differences between this scope and its standard (#31), or null without one. */
export async function standardReport(ctx: PathContext): Promise<StandardReport | null> {
  const s = await readStandard(ctx);
  if (!s) return null;
  const items = await compare(ctx, s.bundle);
  const inStandard = new Set(items.map(choiceKey));
  // A merged kind the standard also sets is not the user's own, even with extra values.
  const own = (await bundleCandidates(ctx)).filter((c) => !inStandard.has(choiceKey(c))).map(({ kind, id }) => ({ kind, id }));
  return { info: s.info, items, own };
}

/** For each item that came from the standard: still as it is there, or changed here. */
export async function standardOrigins(ctx: PathContext): Promise<Record<string, StandardOrigin>> {
  const s = await readStandard(ctx);
  if (!s) return {};
  const out: Record<string, StandardOrigin> = {};
  for (const i of await compare(ctx, s.bundle)) {
    if (i.error || i.status === "missing") continue;
    out[choiceKey(i)] = i.status === "same" || i.status === "partial" ? "standard" : "changed";
  }
  return out;
}

const MERGED = new Set<BundleItemKind>(["permissions", "hooks", "general", "keybindings"]);

/**
 * Import choices for adopting `bundle` as the standard: personal settings stay on top
 * (see the rules at the top of this file).
 */
export async function standardChoices(ctx: PathContext, bundle: KitroomBundle): Promise<BundleChoices> {
  const plan = await planBundleImport(ctx, bundle, {});
  const previous = await readStandard(ctx);
  const before = previous ? await compare(ctx, previous.bundle) : [];
  const was = new Map(before.map((i) => [choiceKey(i), i.status]));
  const out: BundleChoices = {};
  for (const i of plan.items) {
    const k = choiceKey(i);
    const old = was.get(k);
    out[k] = {
      // The previous standard had it and it is not here: the user removed (or skipped) it.
      include: !(i.status === "new" && old === "missing"),
      // Untouched since the previous standard: follow the new one.
      overwrite: !MERGED.has(i.kind) && old === "same",
    };
  }
  return out;
}

/**
 * Values the user filled in for the standard's ${VAR} references in MCP servers, so a
 * server that follows a new standard keeps them. Keys are `mcp:<server>:<VAR>`.
 * Stays in the main process.
 */
export async function standardSecretValues(ctx: PathContext, bundle: KitroomBundle): Promise<Record<string, string>> {
  const mine = (await readManagedMcp(ctx).catch(() => null)) ?? [];
  const previous = await readStandard(ctx);
  const patterns = [...(previous ? await bundleServers(ctx, previous.bundle) : []), ...(await bundleServers(ctx, bundle))];
  const out: Record<string, string> = {};
  for (const s of patterns) {
    const m = mine.find((x) => x.name === s.name);
    if (!m) continue;
    const values: Record<string, string> = {};
    if (!fills(m, s, values)) continue;
    for (const [v, value] of Object.entries(values)) out[`mcp:${s.name}:${v}`] = value;
  }
  return out;
}

/**
 * A new version of the standard with some of this scope's items in it (#32):
 * the standard's bundle, with the chosen items added or replacing the
 * standard's. Made in a throwaway Kitroom home with an empty home and project,
 * so nothing from the tools' files gets in; secrets stay `${VAR}` references.
 * The user proposes it with the team's own review (for example a pull request
 * that replaces the bundle file); Kitroom sends nothing.
 */
export async function proposeStandard(ctx: PathContext, picks: BundleItemRef[]): Promise<KitroomBundle> {
  const current = await readStandard(ctx);
  if (!current) throw new Error("This scope follows no standard.");
  if (picks.length === 0) throw new Error("Choose at least one item.");
  const mine = await buildBundle(ctx, picks, { name: current.bundle.name, description: current.bundle.description });
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const tmp = await mkdtemp(join(tmpdir(), "kitroom-proposal-"));
  try {
    const home = join(tmp, "home");
    await mkdir(home, { recursive: true });
    const project = ctx.project ? join(tmp, "project") : "";
    if (project) await mkdir(project, { recursive: true });
    const sctx: PathContext = { home, project, env: { KITROOM_HOME: join(tmp, "kitroom") } };
    const source = forgePaths(sctx).source;
    for (const [path, content] of Object.entries(current.bundle.files)) {
      await mkdir(dirname(join(source, path)), { recursive: true });
      await writeFile(join(source, path), content);
    }
    const first = await planBundleImport(sctx, mine, {});
    const all: BundleChoices = Object.fromEntries(first.items.map((i) => [choiceKey(i), { include: true, overwrite: true }]));
    const plan = await planBundleImport(sctx, mine, all);
    await commitBundleImport(sctx, mine, all, {}, plan.token);
    // The throwaway home holds only the standard and the picks: export all of it.
    const refs = (await bundleCandidates(sctx)).map((c) => ({ kind: c.kind, id: c.id }));
    return await buildBundle(sctx, refs, { name: current.bundle.name, description: current.bundle.description });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// sending a new version to the git repository (#29)

export interface StandardPushPlan {
  /** The standard as followed now, and the new version, as plain text for a diff. */
  before: string;
  after: string;
  /** Nothing would change: no commit is made. */
  unchanged: boolean;
  url: string;
  path: string;
  ref?: string;
}

/**
 * The new version that "send to the repository" would push: the standard with
 * the picked items in it, made like a proposal (#32), so secrets are `${VAR}`
 * references and nothing else from this computer gets in.
 */
export async function planStandardPush(ctx: PathContext, picks: BundleItemRef[]): Promise<{ plan: StandardPushPlan; bundle: KitroomBundle }> {
  const current = await readStandard(ctx);
  if (!current) throw new Error("This scope follows no standard.");
  const source = current.info.source;
  if (source.kind !== "git" || !source.commit) throw new Error("This standard does not come from a git repository.");
  const bundle = await proposeStandard(ctx, picks);
  return {
    bundle,
    plan: {
      before: bundleAsText(current.bundle),
      after: bundleAsText(bundle),
      unchanged: sameBundle(bundle, current.bundle),
      url: source.url,
      path: source.path,
      ...(source.ref ? { ref: source.ref } : {}),
    },
  };
}

/**
 * Pushes the planned version as one commit and follows it as the standard. Refused
 * when the repository moved on since the version this scope follows.
 */
export async function pushStandard(ctx: PathContext, bundle: KitroomBundle, git: GitRunner): Promise<string> {
  const current = await readStandard(ctx);
  if (!current || current.info.source.kind !== "git" || !current.info.source.commit) throw new Error("This standard does not come from a git repository.");
  const source = current.info.source;
  if (sameBundle(bundle, current.bundle)) throw new Error("Nothing to send: the repository already has these settings.");
  const text = `${JSON.stringify(bundle, null, 2)}\n`;
  const commit = await pushGitBundle(source, text, source.commit!, `Kitroom: update ${source.path}`, git);
  await saveStandard(ctx, bundle, { ...source, commit });
  return commit;
}

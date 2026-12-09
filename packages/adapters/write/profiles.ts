// Profiles (#41): named snapshots of Kitroom's own lists for one scope (work,
// side project, experiments, ...), switched in one step.
//
// A profile is a copy of the scope's `source/` folder as it was, extras and
// secrets included, kept next to it under `profiles/<id>/` with user-only
// permissions. Switching replaces `source/` with the profile's copy, after
// saving the current one as the automatic "before switching" profile. Tool
// files change only on the next apply (preview, backup, undo): an item missing
// from the profile is removed then; a kind the profile does not manage at all is
// left alone in the tools.
import { createHash, randomUUID } from "node:crypto";
import { chmod, cp, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import type { PathContext } from "../types";
import { ensureForgeDirs, forgePaths, writeFileAtomic } from "./store";

/** Id of the automatic profile saved before each switch. */
export const PREVIOUS_PROFILE = "previous";
const ID = /^(?:previous|[a-z0-9-]{1,40}-[0-9a-f]{8})$/;
const MAX_PROFILES = 50;

export interface ProfileSummary {
  id: string;
  name: string;
  /** ISO time of the last save. */
  savedAt: string;
  /** The automatic "before switching" profile. */
  auto: boolean;
  /** Kitroom's lists came from this profile and have not changed since. */
  active: boolean;
  /** Kitroom's lists came from this profile and were edited since. */
  activeEdited: boolean;
  counts: { agents: number; skills: number; mcp: boolean; rule: boolean; claude: boolean };
}

interface Meta {
  name: string;
  savedAt: string;
}

interface Active {
  id: string;
  /** Fingerprint of `source/` right after the switch or save. */
  fingerprint: string;
}

const profilesDir = (ctx: PathContext) => join(forgePaths(ctx).scopeRoot, "profiles");
const activeFile = (ctx: PathContext) => join(profilesDir(ctx), "active.json");

function checkId(id: string): void {
  if (!ID.test(id)) throw new Error("Unknown profile.");
}

async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null)) !== null;
}

async function files(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])) {
    if (e.isFile()) out.push(join(e.parentPath, e.name));
  }
  return out.sort();
}

/** Hash of every file name and content in a folder. */
async function fingerprint(dir: string): Promise<string> {
  const h = createHash("sha256");
  for (const f of await files(dir)) {
    h.update(relative(dir, f).replaceAll("\\", "/"));
    h.update("\0");
    h.update(await readFile(f));
    h.update("\0");
  }
  return h.digest("hex");
}

async function counts(source: string): Promise<ProfileSummary["counts"]> {
  const names = async (d: string, dirs: boolean) =>
    (await readdir(join(source, d), { withFileTypes: true }).catch(() => [])).filter((e) => (dirs ? e.isDirectory() : e.isFile() && e.name.endsWith(".md"))).length;
  const has = (f: string) => exists(join(source, f));
  return {
    agents: await names("subagents", false),
    skills: await names("skills", true),
    mcp: await has("mcp.jsonc"),
    rule: await has("rules/root.md"),
    claude: (await has("permissions.jsonc")) || (await has("claude-hooks.json")) || (await has("claude-settings.json")),
  };
}

/** Copies a folder; every copied file is user-only (they may hold secrets). */
async function copyPrivate(from: string, to: string): Promise<void> {
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true, mode: 0o700 });
  await cp(from, to, { recursive: true });
  for (const f of await files(to)) await chmod(f, 0o600).catch(() => undefined);
}

async function readMeta(dir: string): Promise<Meta | null> {
  try {
    const m = JSON.parse(await readFile(join(dir, "profile.json"), "utf8")) as Partial<Meta>;
    if (typeof m.name !== "string" || typeof m.savedAt !== "string") return null;
    return { name: m.name, savedAt: m.savedAt };
  } catch {
    return null;
  }
}

async function readActive(ctx: PathContext): Promise<Active | null> {
  try {
    const a = JSON.parse(await readFile(activeFile(ctx), "utf8")) as Partial<Active>;
    return typeof a.id === "string" && typeof a.fingerprint === "string" ? { id: a.id, fingerprint: a.fingerprint } : null;
  } catch {
    return null;
  }
}

async function markActive(ctx: PathContext, id: string): Promise<void> {
  const a: Active = { id, fingerprint: await fingerprint(forgePaths(ctx).source) };
  await writeFileAtomic(activeFile(ctx), `${JSON.stringify(a, null, 2)}\n`, 0o600);
}

export async function listProfiles(ctx: PathContext): Promise<ProfileSummary[]> {
  const active = await readActive(ctx);
  const now = active ? await fingerprint(forgePaths(ctx).source) : "";
  const out: ProfileSummary[] = [];
  for (const e of await readdir(profilesDir(ctx), { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || !ID.test(e.name)) continue;
    const dir = join(profilesDir(ctx), e.name);
    const meta = await readMeta(dir);
    if (!meta) continue;
    const isActive = active?.id === e.name;
    out.push({
      id: e.name,
      name: meta.name,
      savedAt: meta.savedAt,
      auto: e.name === PREVIOUS_PROFILE,
      active: isActive && active!.fingerprint === now,
      activeEdited: isActive && active!.fingerprint !== now,
      counts: await counts(join(dir, "source")),
    });
  }
  // The automatic one last, the others newest first.
  return out.sort((a, b) => Number(a.auto) - Number(b.auto) || b.savedAt.localeCompare(a.savedAt));
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "profile"
  );
}

async function store(ctx: PathContext, id: string, name: string): Promise<void> {
  await ensureForgeDirs(ctx);
  const dir = join(profilesDir(ctx), id);
  const tmp = `${dir}.kitroom-${randomUUID().slice(0, 8)}.tmp`;
  await copyPrivate(forgePaths(ctx).source, join(tmp, "source"));
  await writeFileAtomic(join(tmp, "profile.json"), `${JSON.stringify({ name, savedAt: new Date().toISOString() } satisfies Meta, null, 2)}\n`, 0o600);
  await rm(dir, { recursive: true, force: true });
  await rename(tmp, dir);
}

/**
 * Saves the current lists as a profile. A profile with the same name is
 * replaced (`id` given: that one is replaced and may be renamed).
 */
export async function saveProfile(ctx: PathContext, name: string, id?: string): Promise<ProfileSummary> {
  const clean = name.trim();
  if (!clean || clean.length > 60) throw new Error("Give the profile a name (up to 60 characters).");
  const list = await listProfiles(ctx);
  let target = id;
  if (target !== undefined) {
    checkId(target);
    if (target === PREVIOUS_PROFILE || !list.some((p) => p.id === target)) throw new Error("Unknown profile.");
  } else {
    target = list.find((p) => !p.auto && p.name === clean)?.id;
    if (!target && list.filter((p) => !p.auto).length >= MAX_PROFILES) throw new Error(`Up to ${MAX_PROFILES} profiles.`);
    target ??= `${slug(clean)}-${randomUUID().slice(0, 8)}`;
  }
  await store(ctx, target, clean);
  await markActive(ctx, target);
  return (await listProfiles(ctx)).find((p) => p.id === target)!;
}

/**
 * Replaces Kitroom's lists with the profile's. The current lists are saved first
 * as the automatic "before switching" profile, so a switch can be taken back.
 */
export async function switchProfile(ctx: PathContext, id: string, previousName: string): Promise<void> {
  checkId(id);
  const dir = join(profilesDir(ctx), id);
  const meta = await readMeta(dir);
  if (!meta || !(await exists(join(dir, "source")))) throw new Error("Unknown profile.");
  await ensureForgeDirs(ctx);
  const { source } = forgePaths(ctx);

  // Taking the "before switching" profile back: keep a copy of it first, since it is about to be replaced.
  let from = join(dir, "source");
  let staged: string | null = null;
  if (id === PREVIOUS_PROFILE) {
    staged = `${dir}.kitroom-${randomUUID().slice(0, 8)}.from`;
    await copyPrivate(from, staged);
    from = staged;
  }
  try {
    await store(ctx, PREVIOUS_PROFILE, previousName);
    // Copy next to the source folder, then swap, so a failure leaves the old one in place.
    const next = `${source}.kitroom-${randomUUID().slice(0, 8)}.next`;
    const old = `${source}.kitroom-${randomUUID().slice(0, 8)}.old`;
    await copyPrivate(from, next);
    await rename(source, old);
    try {
      await rename(next, source);
    } catch (e) {
      await rename(old, source);
      throw e;
    }
    await rm(old, { recursive: true, force: true });
  } finally {
    if (staged) await rm(staged, { recursive: true, force: true });
  }
  await ensureForgeDirs(ctx);
  // Taking a switch back restores lists no saved profile holds any more.
  if (id === PREVIOUS_PROFILE) await rm(activeFile(ctx), { force: true });
  else await markActive(ctx, id);
}

export async function deleteProfile(ctx: PathContext, id: string): Promise<void> {
  checkId(id);
  await rm(join(profilesDir(ctx), id), { recursive: true, force: true });
  if ((await readActive(ctx))?.id === id) await rm(activeFile(ctx), { force: true });
}

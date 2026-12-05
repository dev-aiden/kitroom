// Importing a settings bundle (#27). A bundle is untrusted input: its paths are
// checked against the places Kitroom keeps originals, every file is read back
// through the normal readers, and nothing reaches the tools until the user
// applies with the usual preview.
//
// The import is staged: the scope's originals are copied to a temporary
// Kitroom home, the bundle is merged in there, and the result is shown item by
// item. Committing repeats the staging (with the secret values the user typed)
// and copies only the files that differ back into the real originals.
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import {
  MANAGED_NAME,
  maskManagedMcp,
  PERMISSION_ACTIONS,
  RESERVED_SKILL_NAMES,
  type ManagedClaudeSettings,
  type ManagedMcpServer,
  type ManagedPermissions,
} from "@kitroom/model";
import type { PathContext } from "../types";
import { BUNDLE_FORMAT, BUNDLE_VERSION, type BundleItemKind, type BundleItemRef, type BundleSecret, type KitroomBundle } from "./bundle";
import { generalPath, importGeneral, maskGeneral, readStoredGeneral, saveManagedGeneral } from "./claude-general";
import { asRawHooks, changedHookCommands, hooksPath, importHooks, readStoredHooks, type RawHooks } from "./claude-hooks";
import { asKeybindingsFile, importKeybindings, keybindingsSource, readStoredKeybindings } from "./claude-keybindings";
import { outputStylesSource } from "./claude-output-styles";
import { configPaths, readManagedMcp, readManagedRule, writeManagedMcp } from "./config-store";
import { maskClaudeSettings } from "./display";
import { importMcp, importRule } from "./import";
import { importPermissions, permissionsPath, readManagedPermissions, saveManagedPermissions } from "./permissions";
import { forgePaths, writeFileAtomic } from "./store";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const MAX_FILES = 2000;
const MAX_BYTES = 20 * 1024 * 1024;
/** Kinds merged value by value into what the scope already has. */
const MERGED = new Set<BundleItemKind>(["permissions", "hooks", "general", "keybindings"]);
/** Originals that may hold secrets: user-only permissions. */
const PRIVATE_FILES = new Set(["mcp.jsonc", "claude-hooks.json", "claude-settings.json"]);

// ---------------------------------------------------------------------------
// parsing

/** Which item a bundle path belongs to, or null if the path is not allowed. */
function itemOf(path: string): BundleItemRef | null {
  if (path.includes("\\") || path.startsWith("/") || path.split("/").some((s) => s === "" || s === "." || s === "..")) return null;
  let m = /^subagents\/([^/]+)\.md$/.exec(path);
  if (m) return MANAGED_NAME.test(m[1]!) ? { kind: "agent", id: m[1]! } : null;
  m = /^skills\/([^/]+)\/.+$/.exec(path);
  if (m) return MANAGED_NAME.test(m[1]!) && !RESERVED_SKILL_NAMES.includes(m[1]!) ? { kind: "skill", id: m[1]! } : null;
  m = /^claude-output-styles\/([^/]+)\.md$/.exec(path);
  if (m) return MANAGED_NAME.test(m[1]!) ? { kind: "outputStyle", id: m[1]! } : null;
  const single: Record<string, BundleItemKind> = {
    "rules/root.md": "rule",
    "mcp.jsonc": "mcp",
    "permissions.jsonc": "permissions",
    "claude-hooks.json": "hooks",
    "claude-settings.json": "general",
    "claude-keybindings.json": "keybindings",
  };
  const kind = single[path];
  return kind ? { kind, id: kind } : null;
}

/** Reads and checks a bundle file. Throws with a readable reason. */
export function parseBundle(text: string): KitroomBundle {
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error("This bundle is too large (over 20 MB).");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file is not a Kitroom bundle (not JSON).");
  }
  if (!isObject(data) || data.format !== BUNDLE_FORMAT) throw new Error("This file is not a Kitroom bundle.");
  if (typeof data.version !== "number" || data.version > BUNDLE_VERSION) throw new Error("This bundle was made by a newer Kitroom. Update the app first.");
  if (!isObject(data.files)) throw new Error("The bundle has no files.");
  const entries = Object.entries(data.files);
  if (entries.length > MAX_FILES) throw new Error("The bundle has too many files.");
  const files: Record<string, string> = {};
  for (const [path, content] of entries) {
    if (typeof content !== "string") throw new Error(`${path}: not text`);
    if (!itemOf(path)) throw new Error(`The bundle has a file Kitroom does not import: ${path}`);
    files[path] = content;
  }
  const skills = new Set(Object.keys(files).map(itemOf).filter((r) => r?.kind === "skill").map((r) => r!.id));
  for (const s of skills) if (files[`skills/${s}/SKILL.md`] === undefined) throw new Error(`Skill "${s}" has no SKILL.md.`);
  const secrets = Array.isArray(data.secrets)
    ? data.secrets.filter(
        (s): s is BundleSecret =>
          isObject(s) && isObject(s.item) && typeof s.item.kind === "string" && typeof s.item.id === "string" && typeof s.field === "string" && typeof s.variable === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(s.variable),
      )
    : [];
  return {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    name: typeof data.name === "string" ? data.name.slice(0, 200) : "",
    ...(typeof data.description === "string" ? { description: data.description.slice(0, 2000) } : {}),
    createdAt: typeof data.createdAt === "string" ? data.createdAt : "",
    items: [],
    files,
    secrets,
  };
}

// ---------------------------------------------------------------------------
// planning

export interface BundleChoice {
  include: boolean;
  /** Replace what is there (whole items) / let the bundle win where both set a value (merged items). */
  overwrite: boolean;
}

export type BundleChoices = Record<string, BundleChoice>;

export interface BundleImportItem extends BundleItemRef {
  /**
   * new: not in this scope yet. same: already there as in the bundle.
   * differs: the scope has other content/values (`overwrite` decides). adds: merged values are only added.
   */
  status: "new" | "same" | "differs" | "adds";
  /** The scope already has a different version (whole items) or different values for the same keys (merged items). */
  conflict: boolean;
  merged: boolean;
  /** Cannot be imported here. */
  unavailable?: "project-keybindings";
  /** The bundle's content could not be read. */
  error?: string;
  /** Display text with secrets hidden, before and after this import (with the current choices). */
  before: string | null;
  after: string | null;
  secrets: { field: string; variable: string }[];
}

export interface BundleImportPlan {
  name: string;
  description?: string;
  createdAt: string;
  items: BundleImportItem[];
  /** Commands Claude Code will run on its own that this import adds (hooks, status line). */
  commands: { event: string; command: string }[];
  /** Kinds first imported from the tools, so the bundle is merged with what is in use. */
  imported: BundleItemKind[];
  /** Fingerprint of the scope's originals; commit refuses if they changed. */
  token: string;
}

export const choiceKey = (r: BundleItemRef) => `${r.kind}:${r.id}`;

function scoped(ctx: PathContext, home: string): PathContext {
  return { ...ctx, env: { ...ctx.env, KITROOM_HOME: home } };
}

async function listFiles(dir: string): Promise<string[]> {
  return (await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []))
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll("\\", "/"))
    .sort();
}

async function fingerprint(dir: string): Promise<string> {
  const h = createHash("sha256");
  for (const f of await listFiles(dir)) h.update(f).update("\0").update(await readFile(join(dir, f))).update("\0");
  return h.digest("hex");
}

const readText = (p: string) => readFile(p, "utf8").catch(() => null);

/** Replaces ${VAR} in every string of a JSON value with the values given for this item. */
function fill<T>(v: T, values: Record<string, string>): T {
  if (!Object.keys(values).length) return v;
  const walk = (x: unknown): unknown => {
    if (typeof x === "string") return x.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, name: string) => values[name] ?? all);
    if (Array.isArray(x)) return x.map(walk);
    if (isObject(x)) return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
    return x;
  };
  return walk(v) as T;
}

const deepEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function permissionsText(p: ManagedPermissions | null): string | null {
  return p ? PERMISSION_ACTIONS.flatMap((a) => p[a].map((e) => `${a}: ${e}`)).join("\n") + "\n" : null;
}

const mcpText = (s: ManagedMcpServer | undefined) => {
  if (!s) return null;
  const { name: _name, ...rest } = maskManagedMcp(s);
  return `${JSON.stringify(rest, null, 2)}\n`;
};
const hooksText = (h: RawHooks | null) => (h ? maskClaudeSettings(JSON.stringify({ hooks: h })) : null);
const generalText = (g: ManagedClaudeSettings | null) => (g ? `${JSON.stringify(maskGeneral(g), null, 2)}\n` : null);
const jsonText = (v: unknown) => (v === null || v === undefined ? null : `${JSON.stringify(v, null, 2)}\n`);

async function skillText(dir: string): Promise<string | null> {
  const files = await listFiles(dir);
  if (!files.includes("SKILL.md")) return null;
  const others = files.filter((f) => f !== "SKILL.md");
  const main = (await readText(join(dir, "SKILL.md"))) ?? "";
  if (!others.length) return main;
  const parts = [main];
  for (const f of others) parts.push(`\n--- ${f} ---\n${(await readText(join(dir, f))) ?? ""}`);
  return parts.join("");
}

/** Merges two keyed maps: new keys are added; keys in both follow `overwrite`. Reports whether any key differed. */
function mergeMap<V>(current: Record<string, V>, incoming: Record<string, V>, overwrite: boolean): { out: Record<string, V>; conflict: boolean } {
  const out = { ...current };
  let conflict = false;
  for (const [k, v] of Object.entries(incoming)) {
    if (!(k in out)) out[k] = v;
    else if (!deepEqual(out[k], v)) {
      conflict = true;
      if (overwrite) out[k] = v;
    }
  }
  return { out, conflict };
}

interface Staged {
  plan: Omit<BundleImportPlan, "token">;
  /** Kitroom home holding the merged originals. */
  stagedSource: string;
  cleanup(): Promise<void>;
}

/** Merges the bundle into a copy of the scope's originals. */
async function stage(ctx: PathContext, bundle: KitroomBundle, choices: BundleChoices, secretValues: Record<string, string>): Promise<Staged> {
  const tmp = await mkdtemp(join(tmpdir(), "kitroom-bundle-"));
  try {
    const bctx = scoped(ctx, join(tmp, "bundle"));
    const sctx = scoped(ctx, join(tmp, "staged"));
    const bsrc = forgePaths(bctx).source;
    const ssrc = forgePaths(sctx).source;
    const real = forgePaths(ctx).source;
    for (const [path, content] of Object.entries(bundle.files)) {
      await mkdir(dirname(join(bsrc, path)), { recursive: true });
      await writeFile(join(bsrc, path), content);
    }
    await mkdir(ssrc, { recursive: true });
    await cp(real, ssrc, { recursive: true }).catch(() => undefined);

    const refs: BundleItemRef[] = [];
    const seen = new Set<string>();
    for (const path of Object.keys(bundle.files).sort()) {
      const r = itemOf(path)!;
      if (r.kind === "mcp") continue;
      if (!seen.has(choiceKey(r))) refs.push(r), seen.add(choiceKey(r));
    }
    let bundleServers: ManagedMcpServer[] = [];
    let mcpError: string | undefined;
    if (bundle.files["mcp.jsonc"] !== undefined) {
      try {
        bundleServers = (await readManagedMcp(bctx)) ?? [];
        const bad = bundleServers.find((s) => !MANAGED_NAME.test(s.name));
        if (bad) throw new Error(`invalid server name: ${bad.name}`);
      } catch (e) {
        mcpError = e instanceof Error ? e.message : String(e);
      }
      if (mcpError) refs.push({ kind: "mcp", id: "mcp" });
      for (const s of bundleServers) refs.push({ kind: "mcp", id: s.name });
    }
    const order: BundleItemKind[] = ["agent", "skill", "rule", "mcp", "permissions", "hooks", "general", "outputStyle", "keybindings"];
    refs.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.id.localeCompare(b.id));

    const valuesFor = (r: BundleItemRef) =>
      Object.fromEntries(
        bundle.secrets
          .filter((s) => s.item.kind === r.kind && s.item.id === r.id && secretValues[`${choiceKey(r)}:${s.variable}`])
          .map((s) => [s.variable, secretValues[`${choiceKey(r)}:${s.variable}`]!]),
      );

    // What Claude Code already runs (after any first import), to list only new commands.
    let beforeHooks: RawHooks | null = null;
    let beforeLine: string | undefined;
    const imported: BundleItemKind[] = [];
    /** Starts managing a kind from the tools first, so the bundle adds to what is in use. */
    const bootstrap = async (kind: BundleItemKind, has: () => Promise<unknown>, run: () => Promise<unknown>) => {
      if ((await has()) !== null || imported.includes(kind)) return;
      try {
        await run();
        imported.push(kind);
      } catch {
        // nothing to import: the bundle starts the list
      }
    };

    // Everything is merged into the staged copy (so the result can be shown even for
    // items left out); commit copies back only the files of chosen items.
    const items: BundleImportItem[] = [];
    for (const r of refs) {
      const choice = choices[choiceKey(r)] ?? { include: true, overwrite: false };
      const values = valuesFor(r);
      const item: BundleImportItem = {
        ...r,
        status: "same",
        conflict: false,
        merged: MERGED.has(r.kind),
        before: null,
        after: null,
        secrets: bundle.secrets.filter((s) => s.item.kind === r.kind && s.item.id === r.id).map(({ field, variable }) => ({ field, variable })),
      };
      items.push(item);
      if (r.kind === "keybindings" && ctx.project) {
        item.unavailable = "project-keybindings";
        continue;
      }
      try {
        switch (r.kind) {
          case "agent":
          case "outputStyle": {
            const dir = r.kind === "agent" ? forgePaths(sctx).agents : outputStylesSource(sctx);
            const incoming = bundle.files[r.kind === "agent" ? `subagents/${r.id}.md` : `claude-output-styles/${r.id}.md`]!;
            const path = join(dir, `${r.id}.md`);
            item.before = await readText(path);
            item.conflict = item.before !== null && item.before !== incoming;
            if (item.before === null || choice.overwrite) {
              await mkdir(dir, { recursive: true });
              await writeFile(path, incoming);
            }
            item.after = await readText(path);
            break;
          }
          case "skill": {
            const dir = join(forgePaths(sctx).skills, r.id);
            const from = join(forgePaths(bctx).skills, r.id);
            item.before = await skillText(dir);
            item.conflict = item.before !== null && item.before !== (await skillText(from));
            if (item.before === null || choice.overwrite) {
              await rm(dir, { recursive: true, force: true });
              await cp(from, dir, { recursive: true });
            }
            item.after = await skillText(dir);
            break;
          }
          case "rule": {
            await bootstrap("rule", () => readManagedRule(sctx), () => importRule(sctx));
            const path = configPaths(sctx).rule;
            item.before = await readText(path);
            const incoming = bundle.files["rules/root.md"]!;
            item.conflict = item.before !== null && (await readManagedRule(sctx))?.body !== (await readManagedRule(bctx))?.body;
            if (item.before === null || choice.overwrite || !item.conflict) {
              await mkdir(dirname(path), { recursive: true });
              await writeFile(path, incoming);
            }
            item.after = await readText(path);
            break;
          }
          case "mcp": {
            if (mcpError) throw new Error(mcpError);
            await bootstrap("mcp", () => readManagedMcp(sctx), () => importMcp(sctx));
            const list = (await readManagedMcp(sctx)) ?? [];
            const current = list.find((s) => s.name === r.id);
            const incoming = fill(bundleServers.find((s) => s.name === r.id)!, values);
            item.before = mcpText(current);
            item.conflict = current !== undefined && !deepEqual(current, incoming);
            const take = !current || choice.overwrite;
            // One file holds every server: only chosen ones go into it.
            if (take && choice.include) await writeManagedMcp(sctx, [...list.filter((s) => s.name !== r.id), incoming]);
            item.after = mcpText(take ? incoming : current);
            break;
          }
          case "permissions": {
            await bootstrap("permissions", () => readManagedPermissions(sctx), () => importPermissions(sctx));
            const current = await readManagedPermissions(sctx);
            const incoming = await readManagedPermissions(bctx);
            if (!incoming) throw new Error("unreadable permissions");
            item.before = permissionsText(current);
            const where = new Map<string, (typeof PERMISSION_ACTIONS)[number]>();
            for (const a of PERMISSION_ACTIONS) for (const e of current?.[a] ?? []) where.set(e, a);
            for (const a of PERMISSION_ACTIONS) {
              for (const e of incoming[a]) {
                const at = where.get(e);
                if (at && at !== a) {
                  item.conflict = true;
                  if (choice.overwrite) where.set(e, a);
                } else if (!at) where.set(e, a);
              }
            }
            const merged: ManagedPermissions = { allow: [], ask: [], deny: [] };
            for (const [e, a] of where) merged[a].push(e);
            await saveManagedPermissions(sctx, merged);
            item.after = permissionsText(await readManagedPermissions(sctx));
            break;
          }
          case "hooks": {
            await bootstrap("hooks", () => readStoredHooks(sctx), () => importHooks(sctx));
            const current = await readStoredHooks(sctx);
            beforeHooks = current;
            const incoming = fill(asRawHooks((await readStoredHooks(bctx)) ?? {}), values);
            item.before = hooksText(current);
            const out: RawHooks = { ...(current ?? {}) };
            for (const [event, groups] of Object.entries(incoming)) {
              const list = [...(out[event] ?? [])];
              for (const g of groups) if (!list.some((x) => deepEqual(x, g))) list.push(g);
              out[event] = list;
            }
            await writeFileAtomic(hooksPath(sctx), `${JSON.stringify({ hooks: asRawHooks(out) }, null, 2)}\n`, 0o600);
            item.after = hooksText(await readStoredHooks(sctx));
            break;
          }
          case "general": {
            await bootstrap("general", () => readStoredGeneral(sctx), () => importGeneral(sctx));
            const stored = await readStoredGeneral(sctx);
            beforeLine = stored?.statusLine?.command;
            const incoming = fill((await readStoredGeneral(bctx)) ?? {}, values);
            item.before = generalText(stored);
            const { env: curEnv, ...curRest } = stored ?? {};
            const { env: inEnv, ...inRest } = incoming;
            const top = mergeMap(curRest as Record<string, unknown>, inRest as Record<string, unknown>, choice.overwrite);
            const env = mergeMap(curEnv ?? {}, inEnv ?? {}, choice.overwrite);
            item.conflict = top.conflict || env.conflict;
            await saveManagedGeneral(sctx, { ...(top.out as ManagedClaudeSettings), ...(Object.keys(env.out).length ? { env: env.out } : {}) });
            item.after = generalText(await readStoredGeneral(sctx));
            break;
          }
          case "keybindings": {
            await bootstrap("keybindings", () => readStoredKeybindings(sctx), () => importKeybindings(sctx));
            const stored = await readStoredKeybindings(sctx);
            const incoming = asKeybindingsFile((await readStoredKeybindings(bctx)) ?? {});
            item.before = jsonText(stored);
            type Block = { context: string; bindings: Record<string, string | null> };
            const blocks = ((stored?.bindings as Block[] | undefined) ?? []).map((b) => ({ ...b, bindings: { ...b.bindings } }));
            for (const b of (incoming.bindings as Block[] | undefined) ?? []) {
              const at = blocks.find((x) => x.context === b.context);
              if (!at) blocks.push({ context: b.context, bindings: { ...b.bindings } });
              else {
                const m = mergeMap(at.bindings, b.bindings, choice.overwrite);
                at.bindings = m.out;
                item.conflict ||= m.conflict;
              }
            }
            const top = mergeMap(stored ?? {}, Object.fromEntries(Object.entries(incoming).filter(([k]) => k !== "bindings")), choice.overwrite);
            item.conflict ||= top.conflict;
            await writeFileAtomic(keybindingsSource(sctx), `${JSON.stringify(asKeybindingsFile({ ...top.out, bindings: blocks }), null, 2)}\n`);
            item.after = jsonText(await readStoredKeybindings(sctx));
            break;
          }
        }
        item.status = item.before === null ? "new" : item.conflict ? "differs" : item.before === item.after ? "same" : "adds";
      } catch (e) {
        item.error = e instanceof Error ? e.message : String(e);
        item.after = item.before;
      }
    }

    const afterHooks = await readStoredHooks(sctx).catch(() => null);
    const afterGeneral = await readStoredGeneral(sctx).catch(() => null);
    const on = (kind: BundleItemKind) => items.some((i) => i.kind === kind && !i.error && !i.unavailable && choices[choiceKey(i)]?.include !== false);
    const commands = on("hooks") ? changedHookCommands(beforeHooks ?? {}, afterHooks ?? {}) : [];
    const line = afterGeneral?.statusLine?.command;
    if (on("general") && line && line !== beforeLine) commands.push({ event: "statusLine", command: line });

    return {
      plan: {
        name: bundle.name,
        ...(bundle.description ? { description: bundle.description } : {}),
        createdAt: bundle.createdAt,
        items,
        commands,
        imported: imported.filter(on),
      },
      stagedSource: ssrc,
      cleanup: () => rm(tmp, { recursive: true, force: true }),
    };
  } catch (e) {
    await rm(tmp, { recursive: true, force: true });
    throw e;
  }
}

/** What importing the bundle with these choices would change. Secret values are not needed to plan. */
export async function planBundleImport(ctx: PathContext, bundle: KitroomBundle, choices: BundleChoices): Promise<BundleImportPlan> {
  const token = await fingerprint(forgePaths(ctx).source);
  const s = await stage(ctx, bundle, choices, {});
  await s.cleanup();
  return { ...s.plan, token };
}

/**
 * Imports the chosen items into the scope's originals (not into the tools: that is
 * the next "Preview & apply"). `secretValues` maps `kind:id:VARIABLE` to the value
 * typed for it; an empty one keeps the ${VAR} reference.
 */
export async function commitBundleImport(
  ctx: PathContext,
  bundle: KitroomBundle,
  choices: BundleChoices,
  secretValues: Record<string, string>,
  token: string,
): Promise<{ items: BundleItemRef[] }> {
  const real = forgePaths(ctx).source;
  if ((await fingerprint(real)) !== token) throw new Error("Your settings changed since this bundle was opened. Open it again.");
  const s = await stage(ctx, bundle, choices, secretValues);
  try {
    const chosen = (r: BundleItemRef) => choices[choiceKey(r)]?.include !== false;
    const usable = s.plan.items.filter((i) => !i.error && !i.unavailable && chosen(i));
    const taken = new Set(usable.map(choiceKey));
    const anyMcp = usable.some((i) => i.kind === "mcp");
    /** A staged file is copied back only when its item was chosen. */
    const belongs = (f: string) => {
      const r = itemOf(f);
      if (!r) return false;
      return r.kind === "mcp" ? anyMcp : taken.has(choiceKey(r));
    };
    const before = new Set(await listFiles(real));
    const after = await listFiles(s.stagedSource);
    for (const f of after) {
      if (!belongs(f)) continue;
      const next = await readFile(join(s.stagedSource, f));
      const prev = before.has(f) ? await readFile(join(real, f)) : null;
      if (prev && prev.equals(next)) continue;
      await writeFileAtomic(join(real, f), next, PRIVATE_FILES.has(f) ? 0o600 : undefined);
    }
    const kept = new Set(after);
    for (const f of before) if (!kept.has(f) && f.startsWith("skills/") && belongs(f)) await rm(join(real, f), { force: true });
    return { items: usable.filter((i) => i.status !== "same").map(({ kind, id }) => ({ kind, id })) };
  } finally {
    await s.cleanup();
  }
}

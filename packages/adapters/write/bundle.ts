// Settings bundles: chosen Kitroom originals of one scope in a single JSON file,
// to share with a teammate or another computer (#26; importing is #27).
//
// A bundle holds Kitroom's own source files (the rulesync source tree and the
// Claude-only stores), keyed by their path under `source/`, so importing needs
// no conversion and keeps every field. Secrets never leave:
//   - values that hold secrets (MCP env / headers / secret-looking arguments and
//     URL query values, Claude settings env, hook env / headers / secret keys)
//     become ${VAR} references and are listed in `secrets`, so the importer
//     knows what to fill in;
//   - an item that still contains a token in a well-known format (an agent body,
//     a hook command, ...) cannot be exported;
//   - the finished bundle is checked once more and refused if a token is found.
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { isModelEnv, maskArgs, MASK, type ManagedMcpServer } from "@kitroom/model";
import type { PathContext } from "../types";
import { keybindingsSource } from "./claude-keybindings";
import { generalPath } from "./claude-general";
import { hooksPath } from "./claude-hooks";
import { outputStylesSource } from "./claude-output-styles";
import { configPaths, readManagedMcp, toRulesyncEntry } from "./config-store";
import { permissionsPath } from "./permissions";
import { findTokens, type TokenKind } from "./secret-lint";
import { forgePaths } from "./store";

export const BUNDLE_FORMAT = "kitroom-bundle";
export const BUNDLE_VERSION = 1;

export type BundleItemKind = "agent" | "skill" | "rule" | "mcp" | "permissions" | "hooks" | "general" | "outputStyle" | "keybindings";

export interface BundleItemRef {
  kind: BundleItemKind;
  /** Name for agents, skills, MCP servers and output styles; the kind itself for single items. */
  id: string;
}

/** A value replaced by a ${VAR} reference. Never carries the value. */
export interface BundleSecret {
  item: BundleItemRef;
  /** Where it was, e.g. `env.GITHUB_TOKEN`, `headers.Authorization`, `args[2]`, `url`. */
  field: string;
  /** The variable the bundle refers to instead. */
  variable: string;
}

export interface BundleCandidate extends BundleItemRef {
  /** Fields that will be replaced by ${VAR} references. */
  secrets: { field: string; variable: string }[];
  /** Tokens left in the item: it cannot be exported. */
  blocked?: TokenKind[];
}

export interface KitroomBundle {
  format: typeof BUNDLE_FORMAT;
  version: typeof BUNDLE_VERSION;
  name: string;
  description?: string;
  createdAt: string;
  items: BundleItemRef[];
  /** Kitroom source files, by POSIX path under `source/`. */
  files: Record<string, string>;
  secrets: BundleSecret[];
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const SECRET_KEY = /(key|token|secret|password|passwd|auth|credential|bearer|cookie|session)/i;
const REF = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const isRef = (v: string) => REF.test(v.trim()) || /^Bearer \$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(v.trim());

/** An environment-variable-style name from parts: `github` + `Authorization` → GITHUB_AUTHORIZATION. */
export function variableName(...parts: string[]): string {
  const name = parts
    .join("_")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  return /^[A-Z_]/.test(name) ? name : `_${name}`;
}

/** Collects replacements for one item; variables are unique within the item. */
class Redactor {
  readonly found: { field: string; variable: string }[] = [];

  ref(field: string, variable: string): string {
    let v = variable;
    for (let i = 2; this.found.some((f) => f.variable === v); i++) v = `${variable}_${i}`;
    this.found.push({ field, variable: v });
    return `\${${v}}`;
  }

  /** env-style record: KEY keeps its own name as the variable when it can. */
  record(field: string, rec: Record<string, string> | undefined, prefix: string[], ownName: boolean): Record<string, string> | undefined {
    if (!rec) return rec;
    return Object.fromEntries(
      Object.entries(rec).map(([k, v]) => {
        if (typeof v !== "string" || v.trim() === "" || isRef(v)) return [k, v];
        const variable = ownName && /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : variableName(...prefix, k);
        const bearer = /^Bearer\s+/i.exec(v);
        return [k, bearer ? `${bearer[0]}${this.ref(`${field}.${k}`, variable)}` : this.ref(`${field}.${k}`, variable)];
      }),
    );
  }

  url(field: string, url: string | undefined, prefix: string[]): string | undefined {
    if (!url || url.includes("${")) return url;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return url;
    }
    const subs: [string, string][] = [];
    const put = (placeholder: string) => {
      const token = `__KITROOM_${subs.length}__`;
      subs.push([token, placeholder]);
      return token;
    };
    if (u.username) u.username = put(this.ref(`${field}.username`, variableName(...prefix, "user")));
    if (u.password) u.password = put(this.ref(`${field}.password`, variableName(...prefix, "password")));
    for (const k of [...new Set(u.searchParams.keys())]) {
      const v = u.searchParams.get(k) ?? "";
      // Only secret-looking parameters: `?page=2` keeps working after import.
      if (v && !isRef(v) && SECRET_KEY.test(k)) u.searchParams.set(k, put(this.ref(`${field}.${k}`, variableName(...prefix, k))));
    }
    let out = u.toString();
    for (const [token, placeholder] of subs) out = out.replace(token, placeholder);
    return out;
  }
}

function redactServer(s: ManagedMcpServer, r: Redactor): ManagedMcpServer {
  const masked = maskArgs(s.args);
  const args = s.args?.map((a, i) => {
    const m = masked?.[i];
    if (m === undefined || m === a || a.includes("${")) return a;
    const flag = /^(-{1,2}[^=]+)=/.exec(a)?.[1] ?? s.args?.[i - 1] ?? "arg";
    const ref = r.ref(`args[${i}]`, variableName(s.name, flag.replace(/^-+/, "")));
    return m.replace(MASK, ref);
  });
  return {
    ...s,
    args,
    env: r.record("env", s.env, [s.name], true),
    headers: r.record("headers", s.headers, [s.name], false),
    url: s.transport === "stdio" ? s.url : r.url("url", s.url, [s.name]),
  };
}

/** Hook JSON: env / headers records, URLs and secret-looking string fields become references. */
function redactHooks(v: unknown, r: Redactor, path: string): unknown {
  if (Array.isArray(v)) return v.map((x, i) => redactHooks(x, r, `${path}[${i}]`));
  if (!isObject(v)) return v;
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) => {
      const here = path ? `${path}.${k}` : k;
      if ((k === "env" || k === "headers") && isObject(x) && Object.values(x).every((s) => typeof s === "string")) {
        return [k, r.record(here, x as Record<string, string>, ["hook", k === "env" ? "" : "header"].filter(Boolean), k === "env")];
      }
      if (k === "url" && typeof x === "string") return [k, r.url(here, x, ["hook"])];
      if (typeof x === "string" && SECRET_KEY.test(k) && x.trim() && !isRef(x)) return [k, r.ref(here, variableName("hook", k))];
      return [k, redactHooks(x, r, here)];
    }),
  );
}

interface Collected extends BundleItemRef {
  files: Record<string, string>;
  /** MCP servers are merged into one mcp.jsonc when the bundle is built. */
  server?: ManagedMcpServer;
  secrets: { field: string; variable: string }[];
}

async function readText(path: string): Promise<string | null> {
  try {
    const text = await readFile(path, "utf8");
    return text.includes("\u0000") ? null : text;
  } catch {
    return null;
  }
}

async function filesIn(dir: string): Promise<string[]> {
  return (await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []))
    .filter((e) => e.isFile() && e.name !== ".DS_Store")
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

async function collect(ctx: PathContext): Promise<Collected[]> {
  const { source, agents, skills } = forgePaths(ctx);
  const rel = (p: string) => relative(source, p).replaceAll("\\", "/");
  const out: Collected[] = [];
  const plain = async (kind: BundleItemKind, id: string, paths: string[]) => {
    const files: Record<string, string> = {};
    for (const p of paths) {
      const text = await readText(p);
      if (text !== null) files[rel(p)] = text;
    }
    if (Object.keys(files).length) out.push({ kind, id, files, secrets: [] });
  };

  for (const p of await filesIn(agents)) if (p.endsWith(".md")) await plain("agent", p.slice(agents.length + 1, -3), [p]);
  for (const e of await readdir(skills, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory()) continue;
    const dir = join(skills, e.name);
    const all = await filesIn(dir);
    if (all.some((p) => rel(p) === `skills/${e.name}/SKILL.md`)) await plain("skill", e.name, all);
  }
  await plain("rule", "rule", [configPaths(ctx).rule]);

  for (const s of (await readManagedMcp(ctx)) ?? []) {
    const r = new Redactor();
    out.push({ kind: "mcp", id: s.name, files: {}, server: redactServer(s, r), secrets: r.found });
  }

  await plain("permissions", "permissions", [permissionsPath(ctx)]);

  const hooksText = await readText(hooksPath(ctx));
  if (hooksText !== null) {
    const r = new Redactor();
    let text = hooksText;
    try {
      text = `${JSON.stringify(redactHooks(JSON.parse(hooksText), r, ""), null, 2)}\n`;
    } catch {
      // unreadable: exported as it is, the token check still applies
    }
    out.push({ kind: "hooks", id: "hooks", files: { [rel(hooksPath(ctx))]: text }, secrets: r.found });
  }

  const generalText = await readText(generalPath(ctx));
  if (generalText !== null) {
    const r = new Redactor();
    let text = generalText;
    try {
      const data = JSON.parse(generalText) as Json;
      if (isObject(data.env)) {
        // Model names (CLAUDE_CODE_SUBAGENT_MODEL, …) are not secrets: keep them as written.
        const env = data.env as Record<string, string>;
        const secret = r.record("env", Object.fromEntries(Object.entries(env).filter(([k]) => !isModelEnv(k))), [], true) ?? {};
        data.env = Object.fromEntries(Object.keys(env).map((k) => [k, isModelEnv(k) ? env[k]! : secret[k]!]));
      }
      text = `${JSON.stringify(data, null, 2)}\n`;
    } catch {
      // see above
    }
    out.push({ kind: "general", id: "general", files: { [rel(generalPath(ctx))]: text }, secrets: r.found });
  }

  const styles = outputStylesSource(ctx);
  for (const p of await filesIn(styles)) if (p.endsWith(".md") && !p.slice(styles.length + 1).includes("/")) await plain("outputStyle", p.slice(styles.length + 1, -3), [p]);
  await plain("keybindings", "keybindings", [keybindingsSource(ctx)]);
  return out;
}

function tokensOf(c: Collected): TokenKind[] {
  const text = [...Object.values(c.files), c.server ? JSON.stringify(toRulesyncEntry(c.server)) : ""].join("\n");
  return findTokens(text);
}

/** Everything the scope manages that could go into a bundle. */
export async function bundleCandidates(ctx: PathContext): Promise<BundleCandidate[]> {
  return (await collect(ctx)).map((c) => {
    const blocked = tokensOf(c);
    return { kind: c.kind, id: c.id, secrets: c.secrets, ...(blocked.length ? { blocked } : {}) };
  });
}

const same = (a: BundleItemRef, b: BundleItemRef) => a.kind === b.kind && a.id === b.id;

/** Builds a bundle from chosen items. Throws if nothing is chosen or a chosen item holds a token. */
export async function buildBundle(ctx: PathContext, chosen: BundleItemRef[], meta: { name: string; description?: string }): Promise<KitroomBundle> {
  const all = await collect(ctx);
  const picked = all.filter((c) => chosen.some((x) => same(x, c)));
  if (!picked.length) throw new Error("Choose at least one item.");
  const blocked = picked.filter((c) => tokensOf(c).length);
  if (blocked.length) throw new Error(`These items contain a token and cannot be exported: ${blocked.map((c) => c.id).join(", ")}`);

  const files: Record<string, string> = {};
  for (const c of picked) Object.assign(files, c.files);
  const servers = picked.flatMap((c) => (c.server ? [c.server] : []));
  if (servers.length) {
    const mcpServers = Object.fromEntries(servers.map((s) => [s.name, toRulesyncEntry(s)]));
    files[relative(forgePaths(ctx).source, configPaths(ctx).mcp).replaceAll("\\", "/")] = `${JSON.stringify({ mcpServers }, null, 2)}\n`;
  }

  const name = meta.name.trim() || "Kitroom settings";
  const bundle: KitroomBundle = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    name,
    ...(meta.description?.trim() ? { description: meta.description.trim() } : {}),
    createdAt: new Date().toISOString(),
    items: picked.map(({ kind, id }) => ({ kind, id })),
    files,
    secrets: picked.flatMap((c) => c.secrets.map((s) => ({ item: { kind: c.kind, id: c.id }, ...s }))),
  };
  // Last check over everything, name and description included.
  const left = findTokens(JSON.stringify(bundle));
  if (left.length) throw new Error(`The bundle still contains a token (${left.join(", ")}); nothing was exported.`);
  return bundle;
}

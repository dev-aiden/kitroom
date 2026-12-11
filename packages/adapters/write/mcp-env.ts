// MCP secrets kept in one place (#40).
//
// A server can refer to a secret as `${VAR}` instead of holding the value. Each
// tool then reads the value from its own environment:
//   - Claude Code expands `${VAR}` in command, args, env, url and headers itself.
//   - Codex does not expand anything. It forwards variables named in `env_vars`
//     (stdio) and reads `bearer_token_env_var` / `env_http_headers` (HTTP).
//     rulesync already turns `Authorization: Bearer ${VAR}` and whole-value
//     `${VAR}` headers into those keys; the env part is done here: `NAME = ${NAME}`
//     on a stdio server becomes `env_vars = ["NAME"]` in the Codex output only.
//     Anything else Codex cannot express is listed by `mcpLoss` (lossy.ts).
//
// The values live in one file, `~/.kitroom/secrets.env` (user-only), as
// `export NAME='value'` lines that the user's shell loads, and Kitroom's own
// terminal passes to the CLIs it starts. Kitroom never edits shell profiles.
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { envRefName, isEnvRef, maskArgs, type ManagedMcpServer } from "@kitroom/model";
import { Reader } from "../shared/read-utils";
import type { PathContext } from "../types";
import { variableName } from "./bundle";
import { readManagedMcp, toRulesyncEntry, writeManagedMcp } from "./config-store";
import { forgeHome, writeFileAtomic } from "./store";

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SECRET_KEY = /(key|token|secret|password|passwd|auth|credential|bearer|cookie|session)/i;

/** URL credentials or a secret-looking query value written as-is. */
function urlHasSecret(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if ((u.username && !u.username.includes("$")) || (u.password && !u.password.includes("$"))) return true;
    return [...u.searchParams].some(([k, v]) => SECRET_KEY.test(k) && v !== "" && !v.includes("${"));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Codex output

/** Env entries Codex can forward from its own environment: `NAME = ${NAME}` on a stdio server. */
export function codexForwardedEnv(s: ManagedMcpServer): string[] {
  if (s.transport !== "stdio" || !s.targets.includes("codex")) return [];
  return Object.entries(s.env ?? {})
    .filter(([k, v]) => envRefName(v) === k)
    .map(([k]) => k)
    .sort();
}

const envVarEntryName = (v: unknown): string | null =>
  typeof v === "string" && NAME.test(v)
    ? v
    : v && typeof v === "object" && !Array.isArray(v) && typeof (v as { name?: unknown }).name === "string" && NAME.test((v as { name: string }).name)
      ? (v as { name: string }).name
      : null;

/**
 * The rulesync entry for the Codex run: forwarded env entries leave `env` and join
 * `envVars` (rulesync writes `env_vars`), after any `env_vars` kept from config.toml.
 * Returns null when the Codex output needs nothing different.
 */
export function codexRulesyncEntry(s: ManagedMcpServer): Record<string, unknown> | null {
  const names = codexForwardedEnv(s);
  if (!names.length) return null;
  const e = toRulesyncEntry(s);
  const kept: unknown[] = Array.isArray(e.env_vars) ? e.env_vars : e.env_vars === undefined ? [] : [e.env_vars];
  // A malformed list from config.toml: leave the server as it is rather than risk it.
  if (kept.some((v) => envVarEntryName(v) === null)) return null;
  const env = { ...(e.env as Record<string, string>) };
  for (const n of names) delete env[n];
  if (Object.keys(env).length) e.env = env;
  else delete e.env;
  delete e.env_vars;
  const have = new Set(kept.map(envVarEntryName));
  e.envVars = [...kept, ...names.filter((n) => !have.has(n))];
  return e;
}

// ---------------------------------------------------------------------------
// secrets.env

export function secretsEnvPath(ctx: PathContext): string {
  return join(forgeHome(ctx), "secrets.env");
}

/** POSIX single quotes: everything literal, `'` written as `'\''`. */
const quote = (v: string) => `'${v.replaceAll("'", `'\\''`)}'`;

function unquote(raw: string): string {
  return (raw.match(/'[^']*'|\\'/g) ?? []).map((p) => (p === "\\'" ? "'" : p.slice(1, -1))).join("");
}

/** An `export NAME='…'` line as this file writes it (a value may span lines). */
const EXPORT_LINE = /^export ([A-Za-z_][A-Za-z0-9_]*)=((?:'[^']*'|\\')+)[ \t]*$/gm;

/** Variables in secrets.env. Lines Kitroom did not write are kept as they are on save. */
export async function readSecretsEnv(ctx: PathContext): Promise<{ values: Map<string, string>; other: string[] }> {
  const text = (await new Reader().text(secretsEnvPath(ctx))) ?? "";
  const values = new Map<string, string>();
  for (const m of text.matchAll(EXPORT_LINE)) values.set(m[1]!, unquote(m[2]!));
  const other = text
    .replace(EXPORT_LINE, "")
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("# Kitroom"));
  return { values, other };
}

export async function writeSecretsEnv(ctx: PathContext, values: Map<string, string>, other: string[] = []): Promise<void> {
  const path = secretsEnvPath(ctx);
  const lines = [
    "# Kitroom: MCP secrets referenced as ${VAR}. Load this file from your shell profile.",
    ...other,
    ...[...values].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `export ${k}=${quote(v)}`),
  ];
  await writeFileAtomic(path, `${lines.join("\n")}\n`, 0o600);
  await chmod(path, 0o600).catch(() => undefined);
}

/** The shell line that loads secrets.env (POSIX shells). */
export function secretsEnvLoadLine(ctx: PathContext): string {
  const path = secretsEnvPath(ctx).replaceAll("'", `'\\''`);
  return `[ -f '${path}' ] && . '${path}'`;
}

// ---------------------------------------------------------------------------
// moving a server's secrets

export interface MovedSecret {
  /** `env.GITHUB_TOKEN`, `headers.Authorization` */
  field: string;
  variable: string;
  /** The variable was already in secrets.env with the same value. */
  reused: boolean;
}

export interface MoveSecretsResult {
  moved: MovedSecret[];
  /** Secret-looking values left as they are (arguments, URL): Codex could not read them from the environment. */
  left: ("args" | "url")[];
  /** Where the values are, and the shell line that loads them. */
  file: string;
  loadLine: string;
}

/**
 * Moves one server's env and header values into secrets.env and leaves `${VAR}`
 * references in their place, in the shapes both tools read:
 *   - env `NAME=value` → `NAME=${NAME}` (Codex forwards it by that name);
 *   - `Authorization: Bearer value` → `Bearer ${VAR}` (Codex `bearer_token_env_var`);
 *   - any other header → `${VAR}` holding the whole value (Codex `env_http_headers`).
 * A name already in secrets.env with another value gets the server's name in front.
 */
export async function moveMcpSecretsToEnv(ctx: PathContext, name: string): Promise<MoveSecretsResult> {
  const list = await readManagedMcp(ctx);
  const server = list?.find((s) => s.name === name);
  if (!list || !server) throw new Error(`No MCP server named "${name}".`);
  const { values, other } = await readSecretsEnv(ctx);
  const moved: MovedSecret[] = [];

  const place = (field: string, wanted: string, value: string): string => {
    for (let i = 1; ; i++) {
      const v = i === 1 ? wanted : `${wanted}_${i}`;
      const have = values.get(v);
      if (have === undefined) {
        values.set(v, value);
        moved.push({ field, variable: v, reused: false });
        return v;
      }
      if (have === value) {
        moved.push({ field, variable: v, reused: true });
        return v;
      }
      // Another value under that name: prefix the server's name once, then number.
      if (i === 1 && !wanted.startsWith(variableName(server.name))) return place(field, variableName(server.name, wanted), value);
    }
  };

  const env = server.env && Object.fromEntries(
    Object.entries(server.env).map(([k, v]) => {
      if (!v.trim() || v.includes("${")) return [k, v];
      return [k, `\${${place(`env.${k}`, NAME.test(k) ? k : variableName(server.name, k), v)}}`];
    }),
  );
  const headers = server.headers && Object.fromEntries(
    Object.entries(server.headers).map(([k, v]) => {
      if (!v.trim() || v.includes("${")) return [k, v];
      const bearer = k.toLowerCase() === "authorization" ? /^Bearer\s+(.+)$/i.exec(v) : null;
      const variable = variableName(server.name, k.toLowerCase() === "authorization" ? "token" : k);
      return [k, bearer ? `Bearer \${${place(`headers.${k}`, variable, bearer[1]!)}}` : `\${${place(`headers.${k}`, variable, v)}}`];
    }),
  );
  if (moved.length) {
    // Values first: a reference never points at a variable that is not saved.
    await writeSecretsEnv(ctx, values, other);
    await writeManagedMcp(ctx, list.map((s) => (s.name === name ? { ...server, env, headers } : s)));
  }

  const left: MoveSecretsResult["left"] = [];
  if (JSON.stringify(maskArgs(server.args)) !== JSON.stringify(server.args)) left.push("args");
  if (urlHasSecret(server.url)) left.push("url");
  return { moved, left, file: secretsEnvPath(ctx), loadLine: secretsEnvLoadLine(ctx) };
}

/** Values still written as-is in a server's env / headers (what the move would take). */
export function literalSecretFields(s: ManagedMcpServer): string[] {
  return [
    ...Object.entries(s.env ?? {}).filter(([, v]) => v.trim() && !v.includes("${")).map(([k]) => `env.${k}`),
    ...Object.entries(s.headers ?? {}).filter(([, v]) => v.trim() && !isEnvRef(v) && !v.includes("${")).map(([k]) => `headers.${k}`),
  ];
}

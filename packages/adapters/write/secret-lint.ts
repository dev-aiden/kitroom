// Secret checks for the preview: tokens in well-known formats written into
// files, and project .env files that git would pick up. Only the kind of token
// and the file are reported, never the value.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { maskArgs, maskUrl, type ManagedMcpServer } from "@kitroom/model";

export type TokenKind = "private-key" | "github" | "anthropic" | "openai" | "slack" | "aws" | "google" | "gitlab" | "stripe" | "npm";

/** Token formats with a fixed prefix, so ordinary text does not match. */
const TOKEN_PATTERNS: { kind: TokenKind; re: RegExp }[] = [
  { kind: "private-key", re: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/ },
  { kind: "github", re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/ },
  { kind: "anthropic", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { kind: "openai", re: /\bsk-(?:proj-|svcacct-)?(?!ant-)[A-Za-z0-9_-]{32,}/ },
  { kind: "slack", re: /\bxox[abpors]-[A-Za-z0-9-]{10,}/ },
  { kind: "aws", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { kind: "google", re: /\bAIza[0-9A-Za-z_-]{35}/ },
  { kind: "gitlab", re: /\bglpat-[A-Za-z0-9_-]{20,}/ },
  { kind: "stripe", re: /\b[rs]k_live_[A-Za-z0-9]{24,}/ },
  { kind: "npm", re: /\bnpm_[A-Za-z0-9]{36}\b/ },
];

/** Kinds of well-known tokens found in the text (empty when none). */
export function findTokens(text: string): TokenKind[] {
  return TOKEN_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.kind);
}

/** Kinds of tokens in `after` that were not already in `before` (a file that keeps its tokens is not news). */
export function newTokens(before: string | null, after: string): TokenKind[] {
  return TOKEN_PATTERNS.filter((p) => {
    const all = new RegExp(p.re.source, "g");
    return [...after.matchAll(all)].some((m) => !before?.includes(m[0]));
  }).map((p) => p.kind);
}

const REF = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const BEARER_REF = /^Bearer \$\{[A-Za-z_][A-Za-z0-9_]*\}$/;

/** A value written as-is rather than as a ${VAR} reference. */
const literal = (v: string) => v.trim() !== "" && !REF.test(v.trim()) && !BEARER_REF.test(v.trim());

/**
 * True when the server would carry a secret written as-is: an env / header value,
 * or an argument or URL query value that looks like a secret (same rules as the masking).
 */
export function mcpHasLiteralSecret(s: ManagedMcpServer): boolean {
  if (Object.values(s.env ?? {}).some(literal) || Object.values(s.headers ?? {}).some(literal)) return true;
  const masked = maskArgs(s.args) ?? [];
  if ((s.args ?? []).some((a, i) => a !== masked[i] && !a.includes("${"))) return true;
  return Boolean(s.url && !s.url.includes("${") && maskUrl(s.url) !== s.url);
}

// ---------------------------------------------------------------------------
// .env and .gitignore

const ENV_FILE = /^\.env(?:\..+)?$/;
const ENV_EXAMPLE = /\.(?:example|sample|template|dist|defaults)$/;

/** A .gitignore line as a matcher for a file name in the project root, or null if it cannot apply. */
function lineMatcher(raw: string): { negate: boolean; test(name: string): boolean } | null {
  let line = raw.replace(/\s+$/, "");
  if (!line || line.startsWith("#")) return null;
  const negate = line.startsWith("!");
  if (negate) line = line.slice(1);
  if (line.endsWith("/")) return null; // directories only
  line = line.replace(/^\*\*\//, "");
  if (line.startsWith("/")) line = line.slice(1);
  if (line.includes("/")) return null; // a path inside a folder: not a root file
  const re = new RegExp(
    `^${line
      .split("")
      .map((c) => (c === "*" ? "[^/]*" : c === "?" ? "[^/]" : c.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
      .join("")}$`,
  );
  return { negate, test: (name) => re.test(name) };
}

/** Root .env files in a git project that neither .gitignore nor .git/info/exclude ignores. */
export async function unignoredEnvFiles(project: string): Promise<string[]> {
  try {
    await stat(join(project, ".git"));
  } catch {
    return []; // not a git repository
  }
  let names: string[];
  try {
    names = (await readdir(project, { withFileTypes: true })).filter((d) => d.isFile() && ENV_FILE.test(d.name) && !ENV_EXAMPLE.test(d.name)).map((d) => d.name);
  } catch {
    return [];
  }
  if (!names.length) return [];
  const lines: string[] = [];
  for (const f of [join(project, ".git", "info", "exclude"), join(project, ".gitignore")]) {
    try {
      lines.push(...(await readFile(f, "utf8")).split(/\r?\n/));
    } catch {
      // missing
    }
  }
  const matchers = lines.map(lineMatcher).filter((m): m is NonNullable<typeof m> => m !== null);
  return names
    .filter((name) => {
      let ignored = false;
      for (const m of matchers) if (m.test(name)) ignored = !m.negate;
      return !ignored;
    })
    .sort();
}

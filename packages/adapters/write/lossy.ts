// Settings that do not carry over to Codex when an item is written for both tools.
//
// Claude Code supports everything Kitroom edits; Codex does not. rulesync drops
// these fields (or writes them in a form Codex does not read), so the preview
// lists them for items whose Codex output changes. Each claim is checked against
// real rulesync output in lossy.test.ts; recheck when rulesync is upgraded.
import { envRefName, type ManagedAgent, type ManagedMcpServer, type ManagedRule, type ManagedSkill } from "@kitroom/model";
import type { PathContext } from "../types";
import { readManagedMcp, readManagedRule } from "./config-store";
import { SKILL_KEYS } from "./import";
import { listAgents, listSkills } from "./store";

export type LossyField =
  /** Agent tool allowlist: a Codex agent can use every tool. */
  | { kind: "tools" }
  /** Agent model set for Claude Code only: Codex uses its default model (no Codex model set). */
  | { kind: "model" }
  /** Other frontmatter Codex does not have (e.g. permissionMode, allowed-tools, license). */
  | { kind: "key"; key: string }
  /** MCP over SSE: Codex connects with stdio or streamable HTTP only. */
  | { kind: "sse" }
  /** MCP header mixing ${VAR} with other text: written as is; Codex does not expand it. */
  | { kind: "header"; name: string }
  /**
   * MCP env value with ${VAR} that is not `NAME = ${NAME}`: Codex can only forward a
   * variable under its own name (`env_vars`), so this one reaches the server as written.
   */
  | { kind: "env"; name: string }
  /** MCP arguments or URL with ${VAR}: Codex does not expand them. */
  | { kind: "args" }
  | { kind: "url" }
  /** Rule line importing another file (`@path`): Claude Code reads that file; Codex has no imports. */
  | { kind: "import"; path: string }
  /** Rule longer than Codex reads by default (project_doc_max_bytes, 32 KiB): the rest is cut off. */
  | { kind: "size"; bytes: number };

export interface LossyItem {
  type: "agent" | "skill" | "mcp" | "rule";
  name: string;
  fields: LossyField[];
}

/** Claude Code agent fields that only change how the agent looks. */
const COSMETIC_AGENT_KEYS = new Set(["color"]);
const ENV_REF = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const BEARER_REF = /^Bearer \$\{[A-Za-z_][A-Za-z0-9_]*\}$/;

export function agentLoss(a: ManagedAgent): LossyField[] {
  if (!a.targets.includes("codex")) return [];
  const out: LossyField[] = [];
  if (a.tools?.length) out.push({ kind: "tools" });
  if (a.model?.trim() && !a.codexModel?.trim()) out.push({ kind: "model" });
  for (const key of Object.keys(a.claudeExtra ?? {})) if (!COSMETIC_AGENT_KEYS.has(key)) out.push({ kind: "key", key });
  return out;
}

export function skillLoss(s: ManagedSkill): LossyField[] {
  if (!s.targets.includes("codex")) return [];
  const out: LossyField[] = [];
  for (const [key, v] of Object.entries(s.extra ?? {})) {
    if (key === "claudecode" && v && typeof v === "object") {
      for (const k of Object.keys(v)) out.push({ kind: "key", key: k });
    } else if (key !== "claudecode" && !SKILL_KEYS.codex.has(key)) {
      out.push({ kind: "key", key });
    }
  }
  return out;
}

export function mcpLoss(m: ManagedMcpServer): LossyField[] {
  if (!m.targets.includes("codex")) return [];
  const out: LossyField[] = [];
  if (m.transport === "sse") out.push({ kind: "sse" });
  if (m.transport === "stdio") {
    for (const [name, value] of Object.entries(m.env ?? {})) {
      if (value.includes("${") && envRefName(value) !== name) out.push({ kind: "env", name });
    }
    if (m.args?.some((a) => a.includes("${"))) out.push({ kind: "args" });
  } else if (m.url?.includes("${")) out.push({ kind: "url" });
  for (const [name, value] of Object.entries(m.headers ?? {})) {
    if (!value.includes("${") || ENV_REF.test(value)) continue;
    if (name.toLowerCase() === "authorization" && BEARER_REF.test(value)) continue;
    out.push({ kind: "header", name });
  }
  return out;
}

/** Codex reads at most this many bytes of AGENTS.md by default (`project_doc_max_bytes`). */
export const CODEX_RULE_MAX_BYTES = 32 * 1024;

/**
 * `@path` imports in a CLAUDE.md body, outside code blocks and code spans. Only
 * tokens that look like a file path count (a `/` or a file extension), at the
 * start of a line or after a space, so e-mail addresses and @mentions do not.
 */
export function ruleImports(body: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1]![0]!;
      else if (f[1]![0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const text = line.replace(/`[^`]*`/g, " ");
    for (const m of text.matchAll(/(?:^|\s)@((?:~\/|\.{1,2}\/|\/)?[\w.-]+(?:\/[\w.-]+)*)/g)) {
      const path = m[1]!.replace(/[.,;:]+$/, "");
      if ((path.includes("/") || /\.[A-Za-z0-9]+$/.test(path)) && !out.includes(path)) out.push(path);
    }
  }
  return out;
}

export function ruleLoss(r: ManagedRule): LossyField[] {
  if (!r.targets.includes("codex")) return [];
  const out: LossyField[] = ruleImports(r.body).map((path) => ({ kind: "import", path }));
  const bytes = Buffer.byteLength(r.body, "utf8");
  if (bytes > CODEX_RULE_MAX_BYTES) out.push({ kind: "size", bytes });
  return out;
}

/**
 * Every managed item that Codex gets only in part, for the lists in the app:
 * no badge means the item carries over to Codex as it is. Read from the stored
 * items, so secret header values never leave the main process.
 */
export async function codexLoss(ctx: PathContext): Promise<LossyItem[]> {
  const [agents, skills, rule, mcp] = await Promise.all([listAgents(ctx), listSkills(ctx), readManagedRule(ctx), readManagedMcp(ctx)]);
  const out: LossyItem[] = [];
  const add = (type: LossyItem["type"], name: string, fields: LossyField[]) => {
    if (fields.length) out.push({ type, name, fields });
  };
  for (const a of agents) add("agent", a.name, agentLoss(a));
  for (const s of skills) add("skill", s.name, skillLoss(s));
  for (const m of mcp ?? []) add("mcp", m.name, mcpLoss(m));
  if (rule) add("rule", "AGENTS.md", ruleLoss(rule));
  return out;
}

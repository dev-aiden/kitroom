// Settings that do not carry over to Codex when an item is written for both tools.
//
// Claude Code supports everything Kitroom edits; Codex does not. rulesync drops
// these fields (or writes them in a form Codex does not read), so the preview
// lists them for items whose Codex output changes. Each claim is checked against
// real rulesync output in lossy.test.ts; recheck when rulesync is upgraded.
import type { ManagedAgent, ManagedMcpServer, ManagedSkill } from "@kitroom/model";
import { SKILL_KEYS } from "./import";

export type LossyField =
  /** Agent tool allowlist: a Codex agent can use every tool. */
  | { kind: "tools" }
  /** Agent model: Codex uses its own default model. */
  | { kind: "model" }
  /** Other frontmatter Codex does not have (e.g. permissionMode, allowed-tools, license). */
  | { kind: "key"; key: string }
  /** MCP over SSE: Codex connects with stdio or streamable HTTP only. */
  | { kind: "sse" }
  /** MCP header mixing ${VAR} with other text: written as is; Codex does not expand it. */
  | { kind: "header"; name: string };

export interface LossyItem {
  type: "agent" | "skill" | "mcp";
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
  if (a.model?.trim()) out.push({ kind: "model" });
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
  for (const [name, value] of Object.entries(m.headers ?? {})) {
    if (!value.includes("${") || ENV_REF.test(value)) continue;
    if (name.toLowerCase() === "authorization" && BEARER_REF.test(value)) continue;
    out.push({ kind: "header", name });
  }
  return out;
}

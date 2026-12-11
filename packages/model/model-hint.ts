// Rule-based model suggestion for Claude Code subagents (#16).
//
// Kitroom never calls an AI, so the suggestion comes from what the agent is
// allowed to do and the words in its name and description. It only fires when
// the case is clear: a read-only agent (an explicit tool list without edit,
// write or shell tools) whose job is either a light lookup (a small, cheap
// model is enough) or a deep read-only audit (a stronger model is worth it
// because it runs rarely and finds more). Everything else inherits the
// session's model, which is the Claude Code default.

/** Tools that only read. An agent limited to these cannot change anything. */
export const READ_ONLY_AGENT_TOOLS = ["Read", "Grep", "Glob", "LS", "WebFetch", "WebSearch"] as const;

export type AgentModelReason = "lightLookup" | "deepReadOnly";

export interface AgentModelHint {
  /** A Claude Code model alias for the agent's `model` field. */
  model: "haiku" | "opus";
  reason: AgentModelReason;
}

const LIGHT = /\b(search|find|locat|look ?up|explor|summar|list|index|scan|grep)|검색|요약|찾|탐색|목록/i;
const DEEP = /\b(secur|vulnerab|architect|threat|audit)|보안|취약|설계|아키텍처/i;

export function isReadOnlyAgent(tools: readonly string[] | undefined): boolean {
  if (!tools || tools.length === 0) return false; // no list = every tool
  return tools.every((t) => (READ_ONLY_AGENT_TOOLS as readonly string[]).includes(t.trim()));
}

/** Suggests a model for an agent, or null when there is no clear case. */
export function suggestAgentModel(agent: { name: string; description: string; tools?: readonly string[] }): AgentModelHint | null {
  if (!isReadOnlyAgent(agent.tools)) return null;
  const text = `${agent.name.replace(/[-_]/g, " ")} ${agent.description}`;
  if (DEEP.test(text)) return { model: "opus", reason: "deepReadOnly" };
  if (LIGHT.test(text)) return { model: "haiku", reason: "lightLookup" };
  return null;
}

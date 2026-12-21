// What a running CLI session needs to pick up a change Kitroom applied (#13).
//
// There is no documented way for another program to make a running session
// reload, so Kitroom only tells the person. Claude Code entries follow
// code.claude.com/docs (2026-12): settings, hooks, subagents and keybindings
// are watched and applied live; new skills may need /reload-skills; output
// style files are read at start. The docs do not say for CLAUDE.md edits or
// MCP config, and Codex's docs could not be checked: those stay "unknown",
// with "start a new session to be sure".
import type { ToolId } from "./index";

export type ReloadKind = "settings" | "hooks" | "skills" | "agents" | "rules" | "mcp" | "outputStyles" | "keybindings" | "codexRules" | "codexConfig";

/** live: applied in the running session. reloadSkills: run /reload-skills if a new skill is missing. restart: start a new session. unknown: not documented. */
export type ReloadHow = "live" | "reloadSkills" | "restart" | "unknown";

const CLAUDE: Partial<Record<ReloadKind, ReloadHow>> = {
  settings: "live",
  hooks: "live",
  agents: "live",
  keybindings: "live",
  skills: "reloadSkills",
  outputStyles: "restart",
};

export interface ReloadAdvice {
  tool: ToolId;
  kind: ReloadKind;
  how: ReloadHow;
}

export function reloadHow(tool: ToolId, kind: ReloadKind): ReloadHow {
  return (tool === "claude" ? CLAUDE[kind] : undefined) ?? "unknown";
}

/** One entry per tool and kind, for the tools that have a session open. */
export function reloadAdvice(changes: { tool: ToolId; kind: ReloadKind }[], running: readonly ToolId[]): ReloadAdvice[] {
  const seen = new Set<string>();
  const out: ReloadAdvice[] = [];
  for (const c of changes) {
    const key = `${c.tool}\0${c.kind}`;
    if (!running.includes(c.tool) || seen.has(key)) continue;
    seen.add(key);
    out.push({ ...c, how: reloadHow(c.tool, c.kind) });
  }
  return out;
}

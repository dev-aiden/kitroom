// How an open Claude Code session picks up a file Kitroom changed (#13).
// Kitroom never reaches into a running session: it only tells the user what
// Claude Code itself does, from Claude Code's docs (checked 2026-12). Anything
// the docs do not say is "unknown", not a guess.

/** What changed, grouped the way Claude Code loads it. */
export type ReloadKind =
  | "agents"
  | "skills"
  | "rules"
  | "settings"
  | "startOnlySettings"
  | "projectMcp"
  | "userMcp"
  | "outputStyles"
  | "keybindings";

/**
 * auto    — Claude Code watches the files and picks the change up by itself.
 * command — a slash command in the session picks it up (no restart).
 * restart — read at session start only: start a new session.
 * unknown — Claude Code's docs do not say.
 */
export type ReloadHow = "auto" | "command" | "restart" | "unknown";

export interface ReloadRule {
  how: ReloadHow;
  /** Slash commands that pick the change up (`command`), or help when `auto` misses one. */
  commands?: string[];
}

export const CLAUDE_RELOAD: Record<ReloadKind, ReloadRule> = {
  // Subagents: "Claude Code watches ~/.claude/agents/ and .claude/agents/ and picks up a new or edited agent file within a few seconds".
  agents: { how: "auto" },
  // Skills: skill folders are watched; /reload-skills when a new skill does not show.
  skills: { how: "auto", commands: ["/reload-skills"] },
  // CLAUDE.md: read at session start and held in memory; /clear or /compact reloads it.
  rules: { how: "command", commands: ["/clear", "/compact"] },
  // settings.json / settings.local.json: watched and reloaded mid-session (permissions, hooks, ...).
  settings: { how: "auto" },
  // `model` and `effortLevel` are read only at session start; /model and /effort change them mid-session.
  startOnlySettings: { how: "command", commands: ["/model", "/effort"] },
  // .mcp.json: "Claude Code reads .mcp.json at session start."
  projectMcp: { how: "restart" },
  // User-scope MCP (`claude mcp add -s user`): the docs do not say for a running session.
  userMcp: { how: "unknown" },
  outputStyles: { how: "unknown" },
  keybindings: { how: "unknown" },
};

/** Display order: what needs the user's action first. */
export const RELOAD_ORDER: readonly ReloadKind[] = [
  "projectMcp",
  "rules",
  "startOnlySettings",
  "userMcp",
  "outputStyles",
  "keybindings",
  "skills",
  "agents",
  "settings",
];

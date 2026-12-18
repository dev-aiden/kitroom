// What each tool supports, and what Kitroom does with it, for the comparison
// table on the Overview. Tool support follows the official docs the adapters'
// paths.ts files were checked against (2026-11/12); support.test.ts keeps the
// two in step. "unknown" means not checked, not "missing".
import { WRITABLE_AGENT_TOOLS, type ToolId } from "./index";

export type SupportFeature =
  | "rules"
  | "agents"
  | "skills"
  | "commands"
  | "mcp"
  | "hooks"
  | "permissions"
  | "outputStyles"
  | "keybindings"
  | "plugins";

export type SupportLevel = "yes" | "partial" | "no" | "unknown";

/** What Kitroom does with the feature for that tool. */
export type KitroomAction = "write" | "move" | "read" | null;

export interface SupportCell {
  level: SupportLevel;
  kitroom: KitroomAction;
  /** i18n note key suffix (`support.note.<note>`), for "partial" and other details. */
  note?: string;
}

export const SUPPORT_TOOLS: readonly ToolId[] = ["claude", "codex", "copilot", "antigravity"];
export const SUPPORT_FEATURES: readonly SupportFeature[] = ["rules", "agents", "skills", "commands", "mcp", "hooks", "permissions", "outputStyles", "keybindings", "plugins"];

const write = (tool: ToolId): KitroomAction => (WRITABLE_AGENT_TOOLS.includes(tool) ? "write" : "read");

export const SUPPORT: Record<SupportFeature, Record<ToolId, SupportCell>> = {
  rules: {
    claude: { level: "yes", kitroom: write("claude"), note: "claudeImports" },
    codex: { level: "yes", kitroom: write("codex"), note: "codexRuleSize" },
    copilot: { level: "yes", kitroom: write("copilot") },
    antigravity: { level: "yes", kitroom: write("antigravity") },
  },
  agents: {
    claude: { level: "yes", kitroom: write("claude") },
    codex: { level: "partial", kitroom: write("codex"), note: "codexAgents" },
    copilot: { level: "yes", kitroom: write("copilot") },
    antigravity: { level: "yes", kitroom: write("antigravity") },
  },
  skills: {
    claude: { level: "yes", kitroom: write("claude") },
    codex: { level: "yes", kitroom: write("codex"), note: "codexSkills" },
    copilot: { level: "yes", kitroom: write("copilot") },
    antigravity: { level: "yes", kitroom: write("antigravity") },
  },
  commands: {
    claude: { level: "partial", kitroom: "move", note: "claudeCommands" },
    codex: { level: "partial", kitroom: "move", note: "codexPrompts" },
    copilot: { level: "unknown", kitroom: null },
    antigravity: { level: "unknown", kitroom: null },
  },
  mcp: {
    claude: { level: "yes", kitroom: write("claude") },
    codex: { level: "partial", kitroom: write("codex"), note: "codexMcp" },
    copilot: { level: "yes", kitroom: write("copilot") },
    antigravity: { level: "yes", kitroom: write("antigravity") },
  },
  hooks: {
    claude: { level: "yes", kitroom: "write" },
    codex: { level: "yes", kitroom: "write", note: "codexHooks" },
    copilot: { level: "yes", kitroom: "read" },
    antigravity: { level: "yes", kitroom: "read" },
  },
  permissions: {
    claude: { level: "yes", kitroom: "write" },
    codex: { level: "partial", kitroom: "write", note: "codexSandbox" },
    copilot: { level: "unknown", kitroom: null },
    antigravity: { level: "unknown", kitroom: null },
  },
  outputStyles: {
    claude: { level: "yes", kitroom: "write" },
    codex: { level: "unknown", kitroom: null },
    copilot: { level: "unknown", kitroom: null },
    antigravity: { level: "unknown", kitroom: null },
  },
  keybindings: {
    claude: { level: "yes", kitroom: "write" },
    codex: { level: "unknown", kitroom: null },
    copilot: { level: "unknown", kitroom: null },
    antigravity: { level: "unknown", kitroom: null },
  },
  // Kitroom installs, removes and turns plugins on or off only through Claude Code's
  // own `claude plugin` command (#6).
  plugins: {
    claude: { level: "yes", kitroom: "write", note: "claudePlugins" },
    codex: { level: "unknown", kitroom: null },
    copilot: { level: "unknown", kitroom: null },
    antigravity: { level: "unknown", kitroom: null },
  },
};

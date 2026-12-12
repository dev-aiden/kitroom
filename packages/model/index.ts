// Common data model for rules, agents, skills and MCP servers across all tools.
//
// Field names follow the rulesync source format (name, description, targets,
// root, globs) so app-managed items can later be exported to a `.rulesync/`
// tree and handed to rulesync for generation.

export type ToolId = "claude" | "codex" | "copilot" | "antigravity";

export const TOOL_IDS: readonly ToolId[] = ["claude", "codex", "copilot", "antigravity"];

/** rulesync target name for each tool. */
export const RULESYNC_TARGET: Record<ToolId, string> = {
  claude: "claudecode",
  codex: "codexcli",
  copilot: "copilotcli",
  antigravity: "antigravity-cli",
};

/**
 * global  — user-wide (~/...)
 * project — checked into a project directory
 * local   — project-specific but private to this user (e.g. CLAUDE.local.md,
 *           per-project MCP servers stored in ~/.claude.json)
 */
export type Scope = "global" | "project" | "local";

export type SourceFormat = "markdown" | "json" | "toml";

/** Where an item was read from. */
export interface Source {
  tool: ToolId;
  scope: Scope;
  /** Absolute path of the file holding the item. */
  path: string;
  format: SourceFormat;
  /** False when the location is not confirmed by the tool's docs yet. */
  verified: boolean;
}

interface ItemBase {
  /** Stable id: `<tool>:<path>` plus `#<name>` for items inside a shared file. */
  id: string;
  name: string;
  description?: string;
  source: Source;
}

export interface Rule extends ItemBase {
  kind: "rule";
  body: string;
  /** True for the top-level instruction file (CLAUDE.md, AGENTS.md...). */
  root: boolean;
  /** File patterns the rule applies to, when the tool supports scoping. */
  globs?: string[];
}

export interface Agent extends ItemBase {
  kind: "agent";
  /** System prompt / instructions. */
  body: string;
  model?: string;
  tools?: string[];
  /** Tool-specific fields kept as-is so nothing is lost on round-trip. */
  extra: Record<string, unknown>;
}

export interface Skill extends ItemBase {
  kind: "skill";
  /** SKILL.md body (without frontmatter). */
  body: string;
  /** Other files bundled with the skill, relative to the skill directory. */
  files: string[];
  extra: Record<string, unknown>;
}

/**
 * A custom slash command / prompt file (Claude Code `commands/*.md`, Codex
 * `prompts/*.md`). Both tools now recommend skills instead; Kitroom shows these
 * read-only and can move them into skills.
 */
export interface Command extends ItemBase {
  kind: "command";
  /** Prompt text (without frontmatter). */
  body: string;
  extra: Record<string, unknown>;
}

export type McpTransport = "stdio" | "http" | "sse";

export interface McpServer extends ItemBase {
  kind: "mcp";
  transport: McpTransport;
  command?: string;
  args?: string[];
  /** May contain secrets. Mask before sending anywhere (see maskMcpServer). */
  env?: Record<string, string>;
  url?: string;
  /** May contain secrets. Mask before sending anywhere (see maskMcpServer). */
  headers?: Record<string, string>;
  enabled: boolean;
  extra: Record<string, unknown>;
}

export type Item = Rule | Agent | Skill | Command | McpServer;

/** A problem found while reading (unparseable file, unexpected shape...). */
export interface ReadIssue {
  path: string;
  message: string;
}

/** Everything read from one tool. */
export interface ToolConfig {
  tool: ToolId;
  rules: Rule[];
  agents: Agent[];
  skills: Skill[];
  commands: Command[];
  mcpServers: McpServer[];
  issues: ReadIssue[];
}

export const MASK = "••••";

const SECRET_NAME = /(key|token|secret|password|passwd|auth|credential|bearer|cookie|session)/i;

export function maskArgs(args?: string[]): string[] | undefined {
  if (!args) return undefined;
  return args.map((arg, i) => {
    // --api-key=xxx
    const eq = arg.match(/^(-{1,2}[^=]+)=(.*)$/);
    if (eq && SECRET_NAME.test(eq[1])) return `${eq[1]}=${MASK}`;
    // --api-key xxx
    const prev = args[i - 1];
    if (prev && /^-{1,2}[^=]+$/.test(prev) && SECRET_NAME.test(prev) && !arg.startsWith("-")) return MASK;
    return arg;
  });
}

export function maskUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.username || u.password) {
      u.username = u.username ? MASK : "";
      u.password = u.password ? MASK : "";
    }
    for (const k of [...u.searchParams.keys()]) u.searchParams.set(k, MASK);
    return u.toString().replaceAll(encodeURIComponent(MASK), MASK);
  } catch {
    return MASK;
  }
}

/**
 * Hides values that may be secrets, keeping structure and key names:
 * env / header values, secret-looking CLI args, URL credentials and query
 * values, and string values in tool-specific extra fields.
 */
/** Numbers and booleans are shown; anything else (strings, tables) may be secret. */
function maskExtra(extra: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, typeof v === "number" || typeof v === "boolean" ? v : MASK]));
}

/** `${VAR}` → `VAR`; anything else (text around it, `${VAR:-default}`) → null. */
export function envRefName(value: string): string | null {
  return /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value.trim())?.[1] ?? null;
}

/**
 * A value that only names an environment variable — `${VAR}`, or `Bearer ${VAR}`
 * for an Authorization header — holds no secret itself, so it is shown as written.
 */
export function isEnvRef(value: string): boolean {
  return envRefName(value) !== null || /^Bearer \$\{[A-Za-z_][A-Za-z0-9_]*\}$/i.test(value.trim());
}

/** Hides env / header values, keeping `${VAR}` references readable. */
export function maskValues(r?: Record<string, string>): Record<string, string> | undefined {
  return r ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" && isEnvRef(v) ? v : MASK])) : undefined;
}

export function maskMcpServer(server: McpServer): McpServer {
  const maskRecord = maskValues;
  const extra = maskExtra(server.extra);
  return {
    ...server,
    args: maskArgs(server.args),
    env: maskRecord(server.env),
    headers: maskRecord(server.headers),
    url: maskUrl(server.url),
    extra,
  };
}

export function maskToolConfig(config: ToolConfig): ToolConfig {
  return { ...config, mcpServers: config.mcpServers.map(maskMcpServer) };
}

// ---------------------------------------------------------------------------
// App-managed items (stored in ~/.kitroom/source as a rulesync source tree)

/** An agent created in Kitroom and applied to the selected tools. */
export interface ManagedAgent {
  /** File-safe identifier: letters, digits, `-` and `_`. Also the output file name. */
  name: string;
  description: string;
  /** System prompt / instructions. */
  body: string;
  /** Claude Code model alias (e.g. "sonnet") or full model id. */
  model?: string;
  /** Claude Code tool allowlist. Empty / undefined = inherit all tools. */
  tools?: string[];
  /** Tools to apply this agent to. */
  targets: ToolId[];
  /** Codex model for this agent (`model` in the Codex agent file). Empty = Codex's default. */
  codexModel?: string;
  /** Codex reasoning effort (`model_reasoning_effort`), e.g. "high". Levels depend on the model. */
  codexReasoningEffort?: string;
  /**
   * Other Claude Code frontmatter fields kept from an imported agent (color,
   * permissionMode, hooks, ...). Not editable in the app; kept on save.
   */
  claudeExtra?: Record<string, unknown>;
  /** Other Codex agent TOML fields kept from an imported agent (model, sandbox_mode, ...). */
  codexExtra?: Record<string, unknown>;
}

export const MANAGED_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Tools Kitroom can write agents to so far. */
export const WRITABLE_AGENT_TOOLS: readonly ToolId[] = ["claude", "codex"];

/** A skill created in Kitroom (SKILL.md only for now). */
export interface ManagedSkill {
  /** File-safe identifier; also the skill folder name. */
  name: string;
  /** When the tool should use this skill. */
  description: string;
  /** SKILL.md body. */
  body: string;
  targets: ToolId[];
  /** Only when called by name (`/name`); the tool does not pick it on its own (`disable-model-invocation`). */
  userOnly?: boolean;
  /** Claude Code autocomplete hint for arguments, e.g. `[issue-number]` (`argument-hint`). */
  argumentHint?: string;
  /**
   * Other frontmatter kept from an imported skill, in rulesync form (top-level
   * keys like `license`, and a `claudecode` section). Not editable; kept on save.
   */
  extra?: Record<string, unknown>;
  /** Files bundled with the skill besides SKILL.md (relative paths). Read-only, kept on save. */
  files?: string[];
}

/** Names that would collide with folders managed by the tools themselves. */
export const RESERVED_SKILL_NAMES: readonly string[] = ["synced"];

export type ManagedKind = "agent" | "skill";

/** An MCP server managed by Kitroom (global scope). */
export interface ManagedMcpServer {
  name: string;
  transport: McpTransport;
  command?: string;
  args?: string[];
  /** Secret values. Never sent to the renderer unmasked. */
  env?: Record<string, string>;
  url?: string;
  /** Secret values. Never sent to the renderer unmasked. */
  headers?: Record<string, string>;
  targets: ToolId[];
  /**
   * Codex-only fields kept as they were in config.toml (startup_timeout_sec,
   * enabled = false, cwd, ...). Not editable in the app; may hold secrets.
   */
  codexExtra?: Record<string, unknown>;
}

/** The global top-level instructions (CLAUDE.md / AGENTS.md) managed by Kitroom. */
export interface ManagedRule {
  body: string;
  targets: ToolId[];
}

/**
 * Claude Code permission rules managed by Kitroom, as written in settings.json:
 * `Tool` or `Tool(pattern)`, e.g. `Bash(git push:*)`, `Read(./.env)`, `mcp__github__*`.
 */
export interface ManagedPermissions {
  allow: string[];
  ask: string[];
  deny: string[];
}

export const PERMISSION_ACTIONS = ["allow", "ask", "deny"] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

/**
 * One Claude Code hook as the app shows it. Fields the form does not edit are in
 * `extra` (masked for display) and are kept from the stored hook on save via `ref`.
 */
export interface ClaudeHook {
  /** "command", or another kind ("prompt", "agent", "http") kept read-only. */
  type: string;
  command?: string;
  /** Seconds. */
  timeout?: number;
  extra?: Record<string, unknown>;
  /** Opaque id of the stored hook this came from (keeps `extra` on save). */
  ref?: string;
}

/** A matcher group: which tools (for tool events) and the hooks to run. */
export interface ClaudeHookGroup {
  /** Tool name pattern, e.g. "Bash" or "Edit|Write". Empty = every tool. */
  matcher: string;
  hooks: ClaudeHook[];
  ref?: string;
}

/** Hooks by event name ("PreToolUse", "Stop", ...), in settings.json order. */
export type ManagedHooks = Record<string, ClaudeHookGroup[]>;

/** Claude Code hook events (code.claude.com/docs/en/hooks), most used first. */
export const CLAUDE_HOOK_EVENTS: readonly string[] = [
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "Stop",
  "SubagentStop",
  "Notification",
  "SessionStart",
  "SessionEnd",
  "PreCompact",
  "PermissionRequest",
  "PostToolUseFailure",
];

/** Claude Code permission modes (code.claude.com/docs/en/permissions). */
export const CLAUDE_PERMISSION_MODES = ["default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"] as const;
export type ClaudePermissionMode = (typeof CLAUDE_PERMISSION_MODES)[number];
/** Modes Claude Code ignores in project (and local) settings. */
export const USER_ONLY_PERMISSION_MODES: readonly ClaudePermissionMode[] = ["auto", "bypassPermissions"];

export const CLAUDE_EFFORT_LEVELS = ["low", "medium", "high", "xhigh"] as const;

/**
 * Claude Code env vars that only name a model (code.claude.com/docs/en/model-config).
 * They hold no secrets, so Kitroom shows them as written instead of hiding them.
 */
export const SUBAGENT_MODEL_ENV = "CLAUDE_CODE_SUBAGENT_MODEL";
export const CLAUDE_MODEL_ENV: readonly string[] = [
  SUBAGENT_MODEL_ENV,
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "ANTHROPIC_DEFAULT_FABLE_MODEL",
];
export const isModelEnv = (name: string) => CLAUDE_MODEL_ENV.includes(name);

/** Codex config.toml top-level values managed by Kitroom. A missing value means the key is not set. */
export interface ManagedCodexSettings {
  /** Codex's default model (`model`). */
  model?: string;
  /**
   * Project scope only (#10): servers from the global config.toml that this project
   * turns off, written as `[mcp_servers.<name>] enabled = false` in .codex/config.toml.
   * Codex reads it only in trusted projects.
   */
  mcpOff?: string[];
}

/** Codex exec policy decisions (prefix_rule `decision`), least restrictive first. */
export const CODEX_RULE_DECISIONS = ["allow", "prompt", "forbidden"] as const;
export type CodexRuleDecision = (typeof CODEX_RULE_DECISIONS)[number];

/** One Codex `prefix_rule`: the command's first words, matched as an exact prefix of its arguments. */
export interface CodexExecRule {
  pattern: string[];
  decision: CodexRuleDecision;
  justification?: string;
}

/** Codex hook events (Codex hooks documentation, 2026-12), most used first. */
export const CODEX_HOOK_EVENTS: readonly string[] = [
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "Stop",
  "SessionStart",
  "SessionEnd",
  "PermissionRequest",
  "SubagentStart",
  "SubagentStop",
  "PreCompact",
  "PostCompact",
  "PreModelRequest",
  "PostModelRequest",
  "Interrupt",
];

/**
 * General Claude Code settings.json values managed by Kitroom. A missing value
 * means the key is not set (Claude Code's default).
 */
export interface ManagedClaudeSettings {
  model?: string;
  effortLevel?: (typeof CLAUDE_EFFORT_LEVELS)[number];
  /** permissions.defaultMode */
  defaultMode?: ClaudePermissionMode;
  /** permissions.additionalDirectories */
  additionalDirectories?: string[];
  /** May contain secrets. Masked before reaching the renderer. */
  env?: Record<string, string>;
  /** Output style name (built-in or a style file's name). */
  outputStyle?: string;
  /** statusLine (command type only). Claude Code runs the command on its own. */
  statusLine?: ClaudeStatusLine;
}

/** One Claude Code keybinding row: in `context`, `key` runs `action` (null = unbound). */
export interface ClaudeKeybinding {
  context: string;
  key: string;
  action: string | null;
}

/** ~/.claude/keybindings.json as the app edits it. */
export interface ManagedKeybindings {
  bindings: ClaudeKeybinding[];
}

/** Claude Code's built-in output styles (`outputStyle` is case-sensitive; empty = Default). */
export const CLAUDE_BUILTIN_OUTPUT_STYLES = ["Proactive", "Concise", "Explanatory", "Learning"] as const;

/** A Claude Code output style file (`output-styles/<id>.md`) managed by Kitroom. */
export interface ManagedOutputStyle {
  /** File name without `.md`. */
  id: string;
  /** Name shown in Claude Code (frontmatter `name`). Empty = the file name. */
  name?: string;
  description?: string;
  /** Frontmatter `keep-coding-instructions`. */
  keepCodingInstructions: boolean;
  body: string;
  /** Other frontmatter keys, read-only: kept from the stored file. */
  extra?: Record<string, unknown>;
}

/** settings.json `statusLine` as Kitroom reads it: `{ "type": "command", ... }`. */
export interface ClaudeStatusLine {
  command: string;
  /** Extra horizontal spacing in characters. */
  padding?: number;
  /** Also re-run every N seconds (minimum 1). */
  refreshInterval?: number;
  hideVimModeIndicator?: boolean;
}

/** Masks a managed MCP server for display (same rules as maskMcpServer). */
export function maskManagedMcp(server: ManagedMcpServer): ManagedMcpServer {
  const maskRecord = maskValues;
  return {
    ...server,
    args: maskArgs(server.args),
    env: maskRecord(server.env),
    headers: maskRecord(server.headers),
    url: maskUrl(server.url),
    codexExtra: server.codexExtra && maskExtra(server.codexExtra),
  };
}

export * from "./keybindings";
export * from "./permission-check";
export * from "./model-hint";
export * from "./reload";

// ---------------------------------------------------------------------------
// Claude Code plugins (read-only view, #5)

export type ClaudePluginScope = "user" | "project" | "local" | "managed" | (string & {});

export interface ClaudePluginInstall {
  scope: ClaudePluginScope;
  version?: string;
  /** For project and local installs: the project the install belongs to. */
  projectPath?: string;
  installPath: string;
}

/** What a plugin brings, by name only (no file contents, no MCP values). */
export interface ClaudePluginComponents {
  skills: string[];
  commands: string[];
  agents: string[];
  /** Hook event names. */
  hooks: string[];
  mcpServers: string[];
  outputStyles: string[];
}

export interface ClaudePlugin {
  /** `name@marketplace`, as Claude Code records it. */
  id: string;
  name: string;
  marketplace: string;
  description?: string;
  version?: string;
  installs: ClaudePluginInstall[];
  /**
   * The enabledPlugins value that applies here (the highest settings file that
   * names the plugin), with the scope it came from. null = no settings file names it.
   */
  enabled: { value: boolean; from: "user" | "project" | "local" } | null;
  components: ClaudePluginComponents | null;
  /** Why components could not be read (e.g. the install folder is gone). */
  problem?: "missing" | "outside";
}

export interface ClaudeMarketplace {
  name: string;
  /** A short source label: `owner/repo`, a git URL, a URL or a local path. */
  source: string;
  lastUpdated?: string;
  autoUpdate?: boolean;
  /** Installed plugins from this marketplace. */
  installed: number;
  /** Plugins its catalog (`.claude-plugin/marketplace.json`) lists: names and descriptions only. */
  available: { name: string; description?: string }[];
}

/** Settings scope a plugin command acts on: user = everywhere, project = shared .claude/settings.json, local = settings.local.json. */
export type PluginScope = "user" | "project" | "local";
export const PLUGIN_SCOPES: readonly PluginScope[] = ["user", "project", "local"];

/** One change made with the official `claude plugin` CLI (#6, #7). */
export type PluginOp =
  | { kind: "install" | "uninstall" | "enable" | "disable" | "update"; plugin: string; scope: PluginScope }
  | { kind: "marketplaceAdd"; source: string; scope: PluginScope }
  | { kind: "marketplaceRemove" | "marketplaceUpdate"; name: string };

/** What a plugin command will do, shown before it runs. */
export interface PluginOpPlan {
  id: string;
  op: PluginOp;
  /** The command as it will run, for display (`claude plugin …`). */
  command: string;
  /** Folder it runs in: the project for project / local scope. */
  cwd: string;
  /** Files the command may change; Kitroom backs them up first. */
  files: string[];
  /** How undo works: the opposite command, or none. */
  reverse: PluginOp | null;
  /** Things to know: `restart`, `team` (shared project file), `no-undo-update`, `keep-data`, `readd-user`. */
  notes: string[];
}

export interface PluginOpRecord {
  id: string;
  at: string;
  op: PluginOp;
  command: string;
  reverse: PluginOp | null;
  /** The project for project / local scope. */
  project?: string;
  undoneAt?: string;
}

export interface ClaudePluginReport {
  root: string;
  /** The project chosen now (its settings count for on / off), if any. */
  project?: string;
  plugins: ClaudePlugin[];
  marketplaces: ClaudeMarketplace[];
}

// ---------------------------------------------------------------------------
// Where skills, agents and MCP servers apply (#8 item → projects, #9 project → items)

export type ScopeItemKind = "skill" | "agent" | "mcp";

/**
 * One place an item comes from. `global`, `project`, `local`: the tool's own
 * files at that scope. `plugin`: a Claude Code plugin that is on there.
 * `pluginOff`: a plugin that is on globally but turned off in this project.
 */
export interface ScopePlace {
  tool: ToolId;
  /** `off`: the project turns this tool's global item off (#10). */
  via: "global" | "project" | "local" | "plugin" | "pluginOff" | "off";
  /** Plugin id (`name@marketplace`) for plugin places. */
  plugin?: string;
}

export interface ScopeRow {
  kind: ScopeItemKind;
  /** As the tool calls it: `plugin:skill` for plugin skills and agents. */
  name: string;
  /** Places that apply everywhere (global files, plugins on for the user). */
  global: ScopePlace[];
  /** Places added (or plugins turned off) by one project, keyed by project path. Missing = nothing project-specific. */
  projects: Record<string, ScopePlace[]>;
}

export interface ScopeMap {
  /** Projects Kitroom manages settings for, plus the one chosen now, that still exist, in path order. */
  projects: string[];
  /** Projects Kitroom managed whose folder is gone. */
  missing: number;
  rows: ScopeRow[];
  /** The project chosen in Kitroom now, if any: the one whose items can be turned off. */
  current: string | null;
}

/** What the chosen project turns off in the files Kitroom writes (#10): Kitroom's copy, or the file while unmanaged. */
export interface ProjectOff {
  claude: { skills: string[]; mcp: string[] };
  codex: { mcp: string[] };
}

export interface ProjectOffChange {
  tool: ToolId;
  kind: "skill" | "mcp";
  name: string;
  off: boolean;
}
export * from "./plugin-command";

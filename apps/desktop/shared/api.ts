// Types shared by main, preload and renderer. Keep this file free of runtime imports.
import type { ClaudeLocalOff, ClaudeLocalState, ItemPlace, ProjectReach, ReachKind, AnyPluginAction, AvailablePlugin, PluginAction, PluginActionResult, PluginLogEntry, PluginReport, StandardPushPlan, UsageReport, StandardInfo, StandardOrigin, StandardReport, BundleCandidate, BundleChoices, BundleImportPlan, BundleItemRef, ChangeSet, CommandTool, DriftEntry, ApplyDetail, ConflictKind, ImportConflict, ItemImportResult, ProfileSummary, RestoreResult, ParityGroup, ParityKind, LegacyCommand, LossyItem, McpImportResult, McpProblem, MoveCommandResult, MoveSecretsResult, PermissionsImportResult, RuleImportResult, UndoResult } from "@kitroom/adapters";
import type { CodexExecRule, ManagedAgent, ManagedClaudeSettings, ManagedCodexSettings, ManagedHooks, ManagedKeybindings, ManagedOutputStyle, ManagedMcpServer, ManagedPermissions, ManagedRule, ManagedSkill, ToolConfig, ToolId } from "@kitroom/model";

export type { ClaudeLocalOff, ClaudeLocalState, ItemPlace, ProjectReach, ReachFrom, ReachItem, ReachKind, AnyPluginAction, MarketplaceAction, MarketplaceActionKind, AvailablePlugin, PluginAction, PluginActionKind, PluginActionResult, PluginLogEntry, PluginScope, PluginComponents, PluginInfo, PluginOrigin, PluginReport, MarketplaceInfo, StandardPushPlan, UsageReport, ToolUsage, UsageEntry, StandardInfo, StandardOrigin, StandardReport, StandardReportItem, StandardSource, StandardStatus, ProfileSummary, ApplyDetail, ApplyDetailFile, RestoreResult, ConflictKind, ImportConflict, ParityGroup, ParityItem, ParityKind, BundleCandidate, BundleChoice, BundleChoices, BundleImportItem, BundleImportPlan, BundleItemKind, BundleItemRef, Change, ChangeSet, DriftEntry, DriftTarget, LossyField, LossyItem, McpProblem, McpProblemKind, MoveSecretsResult, MovedSecret, CommandBlockReason, CommandChange, CommandTool, ClaudeMcpDef, ImportSkipReason, LegacyCommand, MoveCommandResult, PermissionSkipReason, PermissionsImportResult, ItemImportResult, McpImportResult, RuleImportResult, UndoResult, Warning } from "@kitroom/adapters";

/** What the renderer sees of an apply (manifests hold secrets and stay in the main process). */
export interface ApplySummary {
  id: string;
  createdAt: string;
  undoneAt?: string;
  fileCount: number;
  commandCount: number;
}

export type ApplyResult =
  | { ok: true; manifest: ApplySummary }
  | { ok: false; error: string; conflicts?: string[]; expired?: boolean };

export interface AppInfo {
  name: string;
  version: string;
  platform: NodeJS.Platform;
  arch: string;
  electron: string;
  node: string;
  chrome: string;
  /** Project passed with `--project <dir>` on launch, if any. */
  initialProject: string | null;
}

export type Language = "system" | "en" | "ko";

/** Where managed items are written: the user's home (global) or the selected project. */
export type WriteScope = "global" | "project";

export type Theme = "system" | "light" | "dark";

export const TERMINAL_FONT_SIZE = { min: 9, max: 28, default: 13 } as const;

/** GitHub repository whose published releases the update check looks at. */
export const RELEASES_REPO = "dev-aiden/kitroom";

/** A newer release than the running app. */
export interface UpdateInfo {
  version: string;
  url: string;
}

export interface AppSettings {
  language: Language;
  theme: Theme;
  /** Terminal tab font size in px. */
  terminalFontSize: number;
  /** Tools hidden everywhere in the app (overview, terminal). */
  disabledTools: ToolId[];
  /** Ask GitHub for a newer release on launch. */
  checkUpdates: boolean;
}

/** What a terminal tab runs: an official CLI found on PATH, or the user's shell. */
export type LaunchTarget = ToolId | "shell";

export interface TerminalSession {
  id: number;
  target: LaunchTarget;
  cwd: string;
  /** The command line that was started (for display). */
  command: string;
}

export interface ToolOverview {
  id: ToolId;
  label: string;
  /** Path of the CLI binary found on PATH (never executed). */
  binary: string | null;
  /** Binary or any config file found. Undetected tools are hidden in the UI. */
  detected: boolean;
  /** A read adapter exists for this tool. */
  supported: boolean;
  /** Read result with MCP secrets masked. Null when undetected or unsupported. */
  config: ToolConfig | null;
}

export interface Overview {
  home: string;
  project: string | null;
  tools: ToolOverview[];
  /** ISO timestamp. */
  readAt: string;
}

/** The only API the renderer can reach. Exposed by preload as `window.kitroom`. */
export interface KitroomApi {
  getInfo(): Promise<AppInfo>;
  /** Read-only snapshot of every tool's config. `project` null = global scope only. */
  getOverview(project: string | null): Promise<Overview>;
  /** Opens a folder picker. Resolves to the chosen directory or null. */
  pickProject(): Promise<string | null>;
  /**
   * Subscribes to config changes on disk for the project of the last getOverview call.
   * Fires only when the overview actually changed. Returns an unsubscribe function.
   */
  onOverviewChanged(callback: (overview: Overview) => void): () => void;

  // App-managed agents (global scope). Writing goes preview → apply(previewId) → undo.
  listAgents(): Promise<ManagedAgent[]>;
  /** Starts managing the agents the tools already have (in the current write scope). */
  importAgents(): Promise<ItemImportResult>;
  saveAgent(agent: ManagedAgent, previousName?: string): Promise<ManagedAgent>;
  deleteAgent(name: string): Promise<void>;
  listSkills(): Promise<ManagedSkill[]>;
  importSkills(): Promise<ItemImportResult>;
  saveSkill(skill: ManagedSkill, previousName?: string): Promise<ManagedSkill>;
  deleteSkill(name: string): Promise<void>;
  /** Custom commands (Claude Code) and prompts (Codex) of the current scope. */
  listCommands(): Promise<LegacyCommand[]>;
  /** Makes a skill from a command. `removeOriginal` queues the file for deletion by the next apply. */
  moveCommand(tool: CommandTool, name: string, removeOriginal: boolean): Promise<MoveCommandResult>;
  /** Global rule managed by Kitroom, or null if not managed. */
  getRule(): Promise<ManagedRule | null>;
  saveRule(rule: ManagedRule): Promise<ManagedRule>;
  /** Starts managing the global rule with the current CLAUDE.md / AGENTS.md. */
  importRule(): Promise<RuleImportResult>;
  /** Stops managing the global rule (tool files are left as they are). */
  unmanageRule(): Promise<void>;

  /** Managed MCP servers with secret values masked, or null if MCP is not managed. */
  listMcp(): Promise<ManagedMcpServer[] | null>;
  /** Masked values sent back unchanged keep the stored secret. */
  saveMcp(server: ManagedMcpServer, previousName?: string): Promise<ManagedMcpServer>;
  deleteMcp(name: string): Promise<void>;
  /** Adds servers configured in Claude Code / Codex that are not managed yet. */
  importMcp(): Promise<McpImportResult>;
  unmanageMcp(): Promise<void>;
  /** Managed servers that cannot start (command not on PATH, missing file, bad URL). Runs nothing. */
  checkMcp(): Promise<McpProblem[]>;
  /** Moves a server's env / header values to ~/.kitroom/secrets.env, leaving ${VAR} references (#40). */
  moveMcpSecrets(name: string): Promise<MoveSecretsResult>;
  /** Managed items Codex gets only in part (no secret values). */
  codexLoss(): Promise<LossyItem[]>;
  /** Items imported with Claude Code's version while Codex had another (values masked). */
  importConflicts(): Promise<ImportConflict[]>;
  /** Uses one tool's version for a listed item (Kitroom's list only). */
  resolveImportConflict(kind: ConflictKind, name: string, tool: ToolId): Promise<void>;
  /** Claude Code vs Codex in the write scope: counts and one-sided items. */
  parityReport(): Promise<ParityGroup[]>;
  /** MCP server and skill use in the last `days` days, counted from the CLIs' session logs (#46). Names and counts only. */
  readUsage(days: number): Promise<UsageReport>;
  /** Claude Code plugins and marketplaces, read with `claude plugin list --json` (#5). Names only. */
  /** Projects Kitroom keeps lists for that still exist, plus the open one (#8, #9). */
  reachProjects(): Promise<string[]>;
  /** What each detected tool sees in one of those projects, by name and origin only (#9). */
  reachProject(project: string): Promise<ProjectReach>;
  /** Names of skills, agents and MCP servers seen globally or in those projects (#8). */
  reachNames(): Promise<Record<ReachKind, string[]>>;
  /** Where an item of this kind and name is, globally and in those projects (#8). */
  reachItem(kind: ReachKind, name: string): Promise<ItemPlace[]>;
  listPlugins(): Promise<PluginReport>;
  /** Plugins the added marketplaces offer (`claude plugin list --available --json`). */
  listAvailablePlugins(): Promise<AvailablePlugin[]>;
  /** Installs, removes or turns a plugin on or off, or adds, refreshes or removes a marketplace, with the official CLI after a backup (#6, #7). */
  pluginAction(action: AnyPluginAction): Promise<PluginActionResult>;
  /** Plugin and marketplace changes Kitroom ran, newest last (backup paths left out). */
  pluginLog(): Promise<(Omit<PluginLogEntry, "backups"> & { undoable: boolean })[]>;
  /** Undoes a logged plugin change by running the opposite command. */
  undoPluginAction(at: string): Promise<PluginActionResult>;
  /** Saved profiles of the write scope. */
  listProfiles(): Promise<ProfileSummary[]>;
  /** Saves Kitroom's current lists as a profile (same name replaces; `id` replaces that one). */
  saveProfile(name: string, id?: string): Promise<ProfileSummary>;
  /** Replaces Kitroom's lists with a profile's, saving the current ones as "before switching" first. */
  switchProfile(id: string, previousName: string): Promise<void>;
  deleteProfile(id: string): Promise<void>;
  /** Adds the missing tool to a one-sided item (Kitroom's list only). */
  matchParity(kind: ParityKind, name: string): Promise<void>;

  /** What the current scope could put into a settings bundle (no values, only which fields become ${VAR}). */
  bundleCandidates(): Promise<BundleCandidate[]>;
  /** Builds a bundle of the chosen items and asks where to save it. Resolves to the saved path, or null if cancelled. */
  exportBundle(items: BundleItemRef[], meta: { name: string; description?: string }): Promise<string | null>;
  /** Asks for a bundle file and plans importing it into the current scope. Null if cancelled. */
  openBundle(): Promise<{ id: string; plan: BundleImportPlan } | null>;
  /** Plans again with other choices. */
  planBundle(id: string, choices: BundleChoices): Promise<BundleImportPlan>;
  /**
   * Imports the chosen items into Kitroom's originals (the tools change on the next apply).
   * `secrets` maps `kind:id:VARIABLE` to a typed value; empty keeps the ${VAR} reference.
   */
  importBundle(id: string, choices: BundleChoices, secrets: Record<string, string>, token: string): Promise<{ items: BundleItemRef[] }>;
  /** The standard this scope follows (#30), or null. */
  standardInfo(): Promise<StandardInfo | null>;
  /**
   * Asks for a bundle file to follow as the standard and plans adopting it, with choices
   * that keep the user's own settings on top. Import it with `importBundle`. Null if cancelled.
   */
  openStandard(): Promise<{ id: string; plan: BundleImportPlan; choices: BundleChoices } | null>;
  /** Gets the standard's bundle file from a git repository (#28) with the user's own git, and plans adopting it. */
  openStandardFromGit(source: { url: string; path: string; ref?: string }): Promise<{ id: string; plan: BundleImportPlan; choices: BundleChoices }>;
  /** Fetches the standard's repository again: a plan when the bundle changed, else `upToDate`. */
  checkStandardUpdate(): Promise<{ id: string; plan: BundleImportPlan; choices: BundleChoices } | { upToDate: true }>;
  /** Saves a new version of the standard with these items of mine in it (#32), for the team's own review. Null when cancelled. */
  proposeStandard(items: BundleItemRef[]): Promise<string | null>;
  /** The new version "send to the repository" would push (git standards only); kept in the main process until sent. */
  planStandardPush(items: BundleItemRef[]): Promise<{ id: string; plan: StandardPushPlan }>;
  /** Pushes a planned version as one commit with the user's git, then follows it. */
  pushStandard(id: string): Promise<{ commit: string }>;
  /** Differences between this scope and its standard (#31), or null without one. */
  standardReport(): Promise<StandardReport | null>;
  /** `kind:id` of items that came from the standard: still the same, or changed here. */
  standardOrigins(): Promise<Record<string, StandardOrigin>>;
  /** Stops following the standard; items stay as they are. */
  clearStandard(): Promise<void>;

  /** Claude Code permission rules managed by Kitroom (current scope), or null if not managed. */
  getPermissions(): Promise<ManagedPermissions | null>;
  savePermissions(permissions: ManagedPermissions): Promise<ManagedPermissions>;
  /** Starts managing the allow / ask / deny lists of the scope's Claude Code settings.json. */
  importPermissions(): Promise<PermissionsImportResult>;
  /** Stops managing permissions (settings.json is left as it is). */
  unmanagePermissions(): Promise<void>;

  /** Claude Code hooks managed by Kitroom (extras masked), or null if not managed. */
  getHooks(): Promise<ManagedHooks | null>;
  /** Fields the form does not edit are kept from the stored hooks (by ref). */
  saveHooks(hooks: ManagedHooks): Promise<ManagedHooks>;
  /** Starts managing the scope's settings.json hooks, exactly as they are. */
  importHooks(): Promise<{ events: number; hooks: number }>;
  unmanageHooks(): Promise<void>;

  /** General Claude Code settings managed by Kitroom (env values masked), or null if not managed. */
  getClaudeGeneral(): Promise<ManagedClaudeSettings | null>;
  /** Masked env values sent back unchanged keep the stored value. */
  saveClaudeGeneral(settings: ManagedClaudeSettings): Promise<ManagedClaudeSettings>;
  importClaudeGeneral(): Promise<ManagedClaudeSettings>;
  unmanageClaudeGeneral(): Promise<void>;

  /** Codex config.toml top-level values managed by Kitroom (the default model), or null if not managed. */
  getCodexGeneral(): Promise<ManagedCodexSettings | null>;
  saveCodexGeneral(settings: ManagedCodexSettings): Promise<ManagedCodexSettings>;
  importCodexGeneral(): Promise<ManagedCodexSettings>;
  unmanageCodexGeneral(): Promise<void>;

  /** Codex exec policy rules Kitroom writes to kitroom.rules, or null if not managed. */
  getCodexRules(): Promise<CodexExecRule[] | null>;
  saveCodexRules(rules: CodexExecRule[]): Promise<CodexExecRule[]>;
  /** Starts managing with an empty list. */
  startCodexRules(): Promise<CodexExecRule[]>;
  unmanageCodexRules(): Promise<void>;
  /** Codex rules for Kitroom's Claude Code Bash prefix rules (not saved); `skipped` have no exact Codex form. */
  codexRulesFromClaude(): Promise<{ rules: CodexExecRule[]; skipped: string[] }>;

  /** Codex hooks.json hooks managed by Kitroom, or null if not managed. */
  getCodexHooks(): Promise<ManagedHooks | null>;
  saveCodexHooks(hooks: ManagedHooks): Promise<ManagedHooks>;
  importCodexHooks(): Promise<{ events: number; hooks: number }>;
  unmanageCodexHooks(): Promise<void>;
  /** Kitroom's Claude Code command hooks for events Codex has (not saved). */
  claudeHooksForCodex(): Promise<{ hooks: ManagedHooks; skipped: number; projectDir: number }>;

  /** Claude Code output styles managed by Kitroom, or null if not managed. */
  getOutputStyles(): Promise<ManagedOutputStyle[] | null>;
  /** `previousId` renames a style. Extra frontmatter is kept from the stored file. */
  saveOutputStyle(style: ManagedOutputStyle, previousId?: string): Promise<ManagedOutputStyle[]>;
  deleteOutputStyle(id: string): Promise<ManagedOutputStyle[]>;
  /** Starts managing the scope's output style files, exactly as they are. */
  importOutputStyles(): Promise<{ added: string[]; skipped: { name: string; reason: "bad-name" | "unreadable" | "not-a-file" | "too-large" }[] }>;
  unmanageOutputStyles(): Promise<void>;

  /** Claude Code keybindings (global only), or null if not managed / project scope. */
  /** Skills and .mcp.json servers turned off in this project for you only (#10). Project scope only. */
  getLocalOff(): Promise<ClaudeLocalState>;
  saveLocalOff(off: ClaudeLocalOff): Promise<ClaudeLocalState>;
  unmanageLocalOff(): Promise<void>;
  getKeybindings(): Promise<ManagedKeybindings | null>;
  saveKeybindings(bindings: ManagedKeybindings): Promise<ManagedKeybindings>;
  importKeybindings(): Promise<{ bindings: number }>;
  unmanageKeybindings(): Promise<void>;

  /** Computes changes without touching tool config. Secrets are masked. */
  previewApply(): Promise<ChangeSet>;
  /** Applies a preview made by the main process (by id only). */
  apply(previewId: string): Promise<ApplyResult>;
  undo(applyId: string): Promise<UndoResult>;
  history(): Promise<ApplySummary[]>;
  /** One apply's file changes, masked like the preview. */
  applyDetail(applyId: string): Promise<ApplyDetail>;
  /** Undoes every later apply (newest first) to get back to right after this one. */
  restoreTo(applyId: string): Promise<RestoreResult>;
  /** Files Kitroom wrote in the current scope that were changed outside Kitroom since. */
  getDrift(): Promise<DriftEntry[]>;
  /** Makes the file's current content Kitroom's version of its item ("keep this version"). */
  adoptDrift(path: string): Promise<void>;


  /** Chooses where agents, skills, rules and MCP are read from and written to. */
  setWriteScope(scope: WriteScope): Promise<WriteScope>;
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;
  /** Newer published release, or null. Only asks GitHub when the setting is on. */
  checkForUpdate(): Promise<UpdateInfo | null>;

  // Terminal tabs (official CLIs in a pseudo-terminal).
  termSpawn(target: LaunchTarget, cols: number, rows: number): Promise<TerminalSession>;
  termWrite(id: number, data: string): void;
  termResize(id: number, cols: number, rows: number): void;
  termKill(id: number): void;
  onTermData(callback: (id: number, data: string) => void): () => void;
  onTermExit(callback: (id: number, exitCode: number) => void): () => void;
  /** Opens an http(s) link from terminal output in the default browser. */
  openExternal(url: string): void;
  clipboardRead(): Promise<string>;
  clipboardWrite(text: string): void;

  /** Called once the first screen has rendered (used by --smoke-test). Pass an error message on failure. */
  notifyReady(error?: string): void;
}

export const IPC = {
  getInfo: "app:get-info",
  getOverview: "config:get-overview",
  pickProject: "dialog:pick-project",
  overviewChanged: "config:overview-changed",
  rendererReady: "app:renderer-ready",
  listAgents: "forge:list-agents",
  importAgents: "forge:import-agents",
  saveAgent: "forge:save-agent",
  deleteAgent: "forge:delete-agent",
  listSkills: "forge:list-skills",
  importSkills: "forge:import-skills",
  saveSkill: "forge:save-skill",
  deleteSkill: "forge:delete-skill",
  listCommands: "forge:list-commands",
  moveCommand: "forge:move-command",
  getRule: "forge:get-rule",
  saveRule: "forge:save-rule",
  importRule: "forge:import-rule",
  unmanageRule: "forge:unmanage-rule",
  listMcp: "forge:list-mcp",
  saveMcp: "forge:save-mcp",
  deleteMcp: "forge:delete-mcp",
  importMcp: "forge:import-mcp",
  unmanageMcp: "forge:unmanage-mcp",
  checkMcp: "forge:check-mcp",
  moveMcpSecrets: "forge:move-mcp-secrets",
  codexLoss: "forge:codex-loss",
  importConflicts: "forge:import-conflicts",
  resolveImportConflict: "forge:resolve-import-conflict",
  parityReport: "forge:parity-report",
  readUsage: "forge:read-usage",
  reachProjects: "forge:reach-projects",
  reachProject: "forge:reach-project",
  reachNames: "forge:reach-names",
  reachItem: "forge:reach-item",
  listPlugins: "forge:list-plugins",
  listAvailablePlugins: "forge:list-available-plugins",
  pluginAction: "forge:plugin-action",
  pluginLog: "forge:plugin-log",
  undoPluginAction: "forge:undo-plugin-action",
  listProfiles: "forge:list-profiles",
  saveProfile: "forge:save-profile",
  switchProfile: "forge:switch-profile",
  deleteProfile: "forge:delete-profile",
  matchParity: "forge:match-parity",
  bundleCandidates: "forge:bundle-candidates",
  exportBundle: "forge:export-bundle",
  openBundle: "forge:open-bundle",
  planBundle: "forge:plan-bundle",
  importBundle: "forge:import-bundle",
  standardInfo: "forge:standard-info",
  openStandard: "forge:open-standard",
  openStandardFromGit: "forge:open-standard-git",
  checkStandardUpdate: "forge:check-standard-update",
  proposeStandard: "forge:propose-standard",
  planStandardPush: "forge:plan-standard-push",
  pushStandard: "forge:push-standard",
  standardReport: "forge:standard-report",
  standardOrigins: "forge:standard-origins",
  clearStandard: "forge:clear-standard",
  getPermissions: "forge:get-permissions",
  savePermissions: "forge:save-permissions",
  importPermissions: "forge:import-permissions",
  unmanagePermissions: "forge:unmanage-permissions",
  getHooks: "forge:get-hooks",
  saveHooks: "forge:save-hooks",
  importHooks: "forge:import-hooks",
  unmanageHooks: "forge:unmanage-hooks",
  getClaudeGeneral: "forge:get-claude-general",
  saveClaudeGeneral: "forge:save-claude-general",
  importClaudeGeneral: "forge:import-claude-general",
  unmanageClaudeGeneral: "forge:unmanage-claude-general",
  getCodexGeneral: "forge:get-codex-general",
  saveCodexGeneral: "forge:save-codex-general",
  importCodexGeneral: "forge:import-codex-general",
  unmanageCodexGeneral: "forge:unmanage-codex-general",
  getCodexRules: "forge:get-codex-rules",
  saveCodexRules: "forge:save-codex-rules",
  startCodexRules: "forge:start-codex-rules",
  unmanageCodexRules: "forge:unmanage-codex-rules",
  codexRulesFromClaude: "forge:codex-rules-from-claude",
  getCodexHooks: "forge:get-codex-hooks",
  saveCodexHooks: "forge:save-codex-hooks",
  importCodexHooks: "forge:import-codex-hooks",
  unmanageCodexHooks: "forge:unmanage-codex-hooks",
  claudeHooksForCodex: "forge:claude-hooks-for-codex",
  getOutputStyles: "forge:get-output-styles",
  saveOutputStyle: "forge:save-output-style",
  deleteOutputStyle: "forge:delete-output-style",
  importOutputStyles: "forge:import-output-styles",
  unmanageOutputStyles: "forge:unmanage-output-styles",
  getLocalOff: "forge:get-local-off",
  saveLocalOff: "forge:save-local-off",
  unmanageLocalOff: "forge:unmanage-local-off",
  getKeybindings: "forge:get-keybindings",
  saveKeybindings: "forge:save-keybindings",
  importKeybindings: "forge:import-keybindings",
  unmanageKeybindings: "forge:unmanage-keybindings",
  getDrift: "forge:get-drift",
  adoptDrift: "forge:adopt-drift",
  previewApply: "forge:preview",
  apply: "forge:apply",
  undo: "forge:undo",
  history: "forge:history",
  applyDetail: "forge:apply-detail",
  restoreTo: "forge:restore-to",
  getSettings: "settings:get",
  saveSettings: "settings:save",
  checkForUpdate: "app:check-update",
  setWriteScope: "forge:set-write-scope",
  termSpawn: "term:spawn",
  termWrite: "term:write",
  termResize: "term:resize",
  termKill: "term:kill",
  termData: "term:data",
  termExit: "term:exit",
  openExternal: "shell:open-external",
  clipboardRead: "clipboard:read",
  clipboardWrite: "clipboard:write",
} as const;

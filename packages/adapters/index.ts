// Public entry of @kitroom/adapters.
import type { ToolConfig, ToolId } from "@kitroom/model";
import { readAntigravity } from "./antigravity/read";
import { readClaude } from "./claude/read";
import { readCodex } from "./codex/read";
import { readCopilot } from "./copilot/read";
import type { PathContext } from "./types";

export { readAntigravity } from "./antigravity/read";
export { readClaude } from "./claude/read";
export { readCodex } from "./codex/read";
export { readCopilot } from "./copilot/read";
export { scan, TOOLS, type ScanResult, type ScanEntry, type ToolSummary } from "./scan";
export { isSensitive } from "./shared/read-utils";
export type { PathContext } from "./types";

/** Read adapter per tool. */
export const READERS: Record<ToolId, (ctx: PathContext) => Promise<ToolConfig>> = {
  claude: readClaude,
  codex: readCodex,
  copilot: readCopilot,
  antigravity: readAntigravity,
};

// Writing app-managed items (preview → apply → undo).
export {
  apply,
  assertWritable,
  ConflictError,
  history,
  preview,
  undo,
  writableRoots,
  type ApplyManifest,
  type Change,
  type ChangeAction,
  type ChangeSet,
  type CommandEntry,
  type ManifestEntry,
  type PipelineRunners,
  type UndoResult,
  type Warning,
  type WorkerRunner,
} from "./write/pipeline";
export type { ClaudeCliRunner, ClaudeMcpDef, CommandChange } from "./write/claude-mcp";
export {
  deleteMcpServer,
  readManagedMcp,
  readManagedRule,
  saveManagedRule,
  saveMcpServer,
  unmanageMcp,
  unmanageRule,
} from "./write/config-store";
export {
  importAgents,
  importMcp,
  importRule,
  importSkills,
  type ImportSkipReason,
  type ItemImportResult,
  type McpImportResult,
  type RuleImportResult,
} from "./write/import";
export { displayChangeSet } from "./write/display";
export { deleteAgent, deleteSkill, forgeHome, listAgents, migrateLegacyHome, listSkills, saveAgent, saveSkill, writeFileAtomic } from "./write/store";
export {
  listLegacyCommands,
  moveCommand,
  type CommandBlockReason,
  type CommandTool,
  type LegacyCommand,
  type MoveCommandResult,
} from "./write/commands";
export {
  importPermissions,
  readManagedPermissions,
  saveManagedPermissions,
  unmanagePermissions,
  type PermissionSkipReason,
  type PermissionsImportResult,
} from "./write/permissions";
export { importHooks, readManagedHooks, saveManagedHooks, unmanageHooks } from "./write/claude-hooks";
export { importGeneral, readManagedGeneral, saveManagedGeneral, unmanageGeneral } from "./write/claude-general";
export { importCodexGeneral, readCodexGeneral, saveCodexGeneral, unmanageCodexGeneral } from "./write/codex-general";
export { claudeHooksForCodex, importCodexHooks, readCodexHooks, saveCodexHooks, unmanageCodexHooks } from "./write/codex-hooks";
export { readCodexRules, rulesFromClaude, saveCodexRules, startCodexRules, unmanageCodexRules } from "./write/codex-rules";
export {
  deleteOutputStyle,
  importOutputStyles,
  listOutputStyles,
  saveOutputStyle,
  unmanageOutputStyles,
  type OutputStyleImportResult,
} from "./write/claude-output-styles";
export {
  buildBundle,
  bundleCandidates,
  type BundleCandidate,
  type BundleItemKind,
  type BundleItemRef,
  type BundleSecret,
  type KitroomBundle,
} from "./write/bundle";
export {
  choiceKey,
  commitBundleImport,
  parseBundle,
  planBundleImport,
  type BundleChoice,
  type BundleChoices,
  type BundleImportItem,
  type BundleImportPlan,
} from "./write/bundle-import";
export {
  clearStandard,
  planStandardPush,
  proposeStandard,
  pushStandard,
  readStandard,
  saveStandard,
  standardChoices,
  standardInfo,
  standardOrigins,
  standardReport,
  standardSecretValues,
  type StandardInfo,
  type StandardOrigin,
  type StandardPushPlan,
  type StandardReport,
  type StandardReportItem,
  type StandardSource,
  type StandardStatus,
} from "./write/standard";
export { checkGitSource, fetchGitBundle, gitRunner, GitPushRejected, sameBundle, type GitRunner, type GitStandardSource } from "./write/standard-git";
export { checkMcpServers, type McpProblem, type McpProblemKind } from "./write/mcp-check";
export { moveMcpSecretsToEnv, readSecretsEnv, secretsEnvPath, type MoveSecretsResult, type MovedSecret } from "./write/mcp-env";
export { listImportConflicts, resolveImportConflict, type ConflictKind, type ImportConflict } from "./write/import-conflicts";
export { matchParity, parityReport, type ParityGroup, type ParityItem, type ParityKind } from "./write/parity";
export { applyDetail, restoreTo, type ApplyDetail, type ApplyDetailFile, type RestoreResult } from "./write/pipeline";
export { deleteProfile, listProfiles, saveProfile, switchProfile, PREVIOUS_PROFILE, type ProfileSummary } from "./write/profiles";
export { codexLoss, type LossyField, type LossyItem } from "./write/lossy";
export { adoptDrift, detectDrift, type DriftEntry, type DriftTarget } from "./write/drift";
export { importKeybindings, readManagedKeybindings, saveManagedKeybindings, unmanageKeybindings } from "./write/claude-keybindings";
export {
  parseAvailablePlugins,
  parseMarketplaceList,
  parsePluginList,
  pluginComponents,
  readAvailablePlugins,
  readPlugins,
  type AvailablePlugin,
  type ClaudeOutputRunner,
  type MarketplaceInfo,
  type PluginComponents,
  type PluginInfo,
  type PluginOrigin,
  type PluginReport,
} from "./claude-plugins";
export {
  canUndo,
  checkAgainstReport,
  checkMarketplaceAction,
  checkPluginAction,
  isMarketplaceAction,
  marketplaceActionArgs,
  pluginActionArgs,
  pluginActionScope,
  pluginSettingsFile,
  readPluginLog,
  readPluginsHere,
  runPluginAction,
  undoPluginAction,
  type AnyPluginAction,
  type MarketplaceAction,
  type MarketplaceActionKind,
  type PluginAction,
  type PluginActionKind,
  type PluginActionResult,
  type PluginLogEntry,
  type PluginScope,
} from "./claude-plugin-actions";
export { buildLocalSettings, localState, readStoredLocal, saveLocal, unmanageLocal, type ClaudeLocalOff, type ClaudeLocalState } from "./write/claude-local";
export { itemPlaces, knownProjects, projectReach, reachNames, type ItemPlace, type ProjectReach, type ReachFrom, type ReachItem, type ReachKind } from "./reach";
export { claudeProjectFolder, mcpServerOf, readUsage, type ToolUsage, type UsageEntry, type UsageReport } from "./usage";

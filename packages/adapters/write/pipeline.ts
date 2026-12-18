// Preview → apply → undo for app-managed items.
//
// 1. preview: rulesync generates into a throw-away staging home (separate process).
//    Staged files are compared with the real ones. Nothing real is touched.
//    Shared files rulesync merges into (Codex config.toml) are copied into the
//    staging home first, so keys Kitroom does not manage are preserved.
// 2. apply:   re-checks that nothing changed since the preview, backs up originals
//    to ~/.kitroom/backups/<id>/, writes files atomically, then runs the
//    planned Claude Code CLI commands for MCP servers.
// 3. undo:    restores the backup / runs the reverse commands. Anything the user
//    changed after the apply is kept.
//
// Command files the user moved into skills (retired.json) are deleted by the
// next apply, shown in the preview and backed up like any other change.
//
// Every file path is checked by `assertWritable` before it is written.
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse as parseYaml } from "yaml";
import { RULESYNC_TARGET, WRITABLE_AGENT_TOOLS, type ReloadKind, type ToolId } from "@kitroom/model";
import { claudePaths } from "../claude/paths";
import { codexPaths } from "../codex/paths";
import { isSensitive } from "../shared/read-utils";
import type { PathContext } from "../types";
import {
  currentClaudeServers,
  planClaudeMcp,
  runClaudeChange,
  sameDef,
  type ClaudeCliRunner,
  type ClaudeMcpDef,
  type CommandChange,
} from "./claude-mcp";
import { readManagedMcp, readManagedRule, toRulesyncEntry } from "./config-store";
import { codexRulesyncEntry } from "./mcp-env";
import { changedHookCommands, readStoredHooks } from "./claude-hooks";
import { literalEnvNames, readStoredGeneral, statusLineFrom } from "./claude-general";
import { readCodexGeneral, setCodexModel } from "./codex-general";
import { buildLocalSettings, claudeLocalFile, readStoredLocal } from "./claude-local";
import { buildCodexHooksFile, readStoredCodexHooks } from "./codex-hooks";
import { newAllowRules, parseKitroomRules, readCodexRules, renderCodexRules } from "./codex-rules";
import { outputStylesDir, readStoredOutputStyles } from "./claude-output-styles";
import { buildKeybindings, keybindingsFile, readStoredKeybindings } from "./claude-keybindings";
import { maskClaudeDef, maskerFor } from "./display";
import { sessionReloadKinds } from "./session-reload";
import { agentLoss, mcpLoss, ruleLoss, skillLoss, type LossyItem } from "./lossy";
import { editedOutside, managedPartsHash, sharedFiles } from "./managed-parts";
import { mcpHasLiteralSecret, newTokens, unignoredEnvFiles, type TokenKind } from "./secret-lint";
import { buildClaudeSettings, permissionListsOf } from "./claude-settings";
import { claudeSettingsPath, readManagedPermissions, removedPermissions } from "./permissions";
import {
  ensureForgeDirs,
  forgePaths,
  listAgents,
  listBackupIds,
  listSkills,
  readRetired,
  readState,
  writeFileAtomic,
  writeRetired,
  writeState,
} from "./store";

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

function trimStrings(v: unknown): unknown {
  if (typeof v === "string") return v.trimEnd();
  if (Array.isArray(v)) return v.map(trimStrings);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trimStrings(x)]));
  return v;
}

/** True if two Markdown files have equal frontmatter data and the same body. */
export function sameMarkdown(a: string, b: string): boolean {
  const ma = FRONTMATTER.exec(a);
  const mb = FRONTMATTER.exec(b);
  if (!ma || !mb) return false;
  // Blank lines around the body and YAML block styles (`>` vs `>-`) do not change meaning.
  const body = (x: string) => x.replace(/\r\n/g, "\n").replace(/^\n+/, "").trimEnd();
  if (body(ma[2]!) !== body(mb[2]!)) return false;
  try {
    return isDeepStrictEqual(trimStrings(parseYaml(ma[1]!)), trimStrings(parseYaml(mb[1]!)));
  } catch {
    return false;
  }
}

/** Starts the rulesync worker with the given env and cwd; resolves when it exits with code 0. */
export type WorkerRunner = (job: { env: Record<string, string>; cwd: string }) => Promise<void>;

export type ClaudeUnavailable = "not-found" | "inside-session";

export interface PipelineRunners {
  worker: WorkerRunner;
  /** Runs the Claude Code CLI. Null when it cannot be used (see claudeUnavailable). */
  claude: ClaudeCliRunner | null;
  /** Why `claude` is null. Default: "not-found". */
  claudeUnavailable?: ClaudeUnavailable;
}

export type ChangeAction = "create" | "modify" | "delete" | "unchanged";

export interface Change {
  /** Absolute path of the real file. */
  path: string;
  action: ChangeAction;
  before: string | null;
  after: string | null;
  /** sha256 of `before` (null = file did not exist). Checked again at apply time. */
  beforeHash: string | null;
  /** The file exists but was not written by Kitroom (it will be replaced). */
  unmanagedOverwrite: boolean;
  /** Only part of a shared file changes; other settings in it are kept. */
  merged: boolean;
  /** Kitroom wrote this file, and it was changed outside Kitroom since (applying replaces those edits). */
  externalEdit?: boolean;
}

export type Warning =
  | {
      kind: "unmanaged-mcp";
      tool: "claude" | "codex";
      /** MCP servers configured in the tool but not in Kitroom: applying removes them. */
      names: string[];
    }
  | {
      /** AGENTS.override.md exists: Codex reads it instead of the AGENTS.md we write. */
      kind: "codex-rule-override";
      path: string;
    }
  | {
      /**
       * Project MCP files change. Claude Code asks before using servers from .mcp.json;
       * Codex reads .codex/config.toml only in trusted projects.
       */
      kind: "project-mcp";
    }
  | {
      /** Literal secret values would be written into project files (often committed to git). */
      kind: "project-mcp-secrets";
      names: string[];
    }
  | {
      /** Original files of commands moved into skills: they are deleted. */
      kind: "moved-commands";
      paths: string[];
    }
  | {
      /** Claude Code permission rules in settings.json that applying removes (not in Kitroom's lists). */
      kind: "removed-permissions";
      entries: string[];
    }
  | {
      /** Hook commands Claude Code will run on its own that are new or changed. */
      kind: "hook-commands";
      commands: { event: string; command: string }[];
      /** Written into the project's shared .claude/settings.json (teammates run them too). */
      project: boolean;
    }
  | {
      /** Hook commands Codex will run on its own (after the user trusts them in /hooks) that are new or changed. */
      kind: "codex-hook-commands";
      commands: { event: string; command: string }[];
      project: boolean;
    }
  | {
      /** Commands new Codex allow rules let run without asking. */
      kind: "codex-allow-rules";
      commands: string[];
      project: boolean;
    }
  | {
      /** The default permission mode skips prompts (bypassPermissions / dontAsk). */
      kind: "permission-mode";
      mode: string;
    }
  | {
      /** Settings of items written for Codex that Codex does not get (see lossy.ts). */
      kind: "codex-lossy";
      items: LossyItem[];
    }
  | {
      /** Env values written as-is into the project's shared .claude/settings.json. */
      kind: "project-settings-env";
      names: string[];
    }
  | {
      /** Tokens in well-known formats (GitHub, Anthropic, AWS, ...) newly written into files. Kinds only, never values. */
      kind: "hardcoded-tokens";
      files: { path: string; kinds: TokenKind[] }[];
    }
  | {
      /** Project .env files that git does not ignore (root .gitignore / .git/info/exclude). */
      kind: "env-not-ignored";
      files: string[];
    };

export interface ChangeSet {
  id: string;
  createdAt: string;
  changes: Change[];
  /** Claude Code CLI commands (MCP servers). */
  commands: CommandChange[];
  warnings: Warning[];
  /** Set when commands are planned but the Claude Code CLI cannot be used. */
  blocked?: ClaudeUnavailable;
  /** Kinds of Claude Code configuration this changes, to say how open sessions pick them up (#13). */
  reload?: ReloadKind[];
}

export interface ManifestEntry {
  path: string;
  action: Exclude<ChangeAction, "unchanged">;
  beforeHash: string | null;
  afterHash: string | null;
  /** Backup file name inside the backup folder (for modify / delete). */
  backup: string | null;
  /** Copy of what this apply wrote (create / modify), for the timeline. Missing in older backups. */
  written?: string | null;
  /** Ownership record before this apply (hash in state.json, or null if not owned). */
  previouslyManaged: string | null;
}

export interface CommandEntry {
  tool: "claude";
  name: string;
  before: ClaudeMcpDef | null;
  after: ClaudeMcpDef | null;
}

export interface ApplyManifest {
  id: string;
  createdAt: string;
  entries: ManifestEntry[];
  commands?: CommandEntry[];
  undoneAt?: string;
}

export class ConflictError extends Error {
  constructor(readonly paths: string[]) {
    super(`Changed since the preview: ${paths.join(", ")}. Preview again.`);
  }
}

export const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

function inside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

const isProject = (ctx: PathContext) => ctx.project !== "";

/**
 * A project folder Kitroom may write into. Refuses the home folder and its
 * parents (project paths would then hit the global config) and Kitroom's own folder.
 */
export function assertProjectAllowed(ctx: PathContext): void {
  if (!isProject(ctx)) return;
  const p = ctx.project;
  if (!isAbsolute(p) || resolve(p) !== p) throw new Error(`invalid project folder: ${p}`);
  const home = resolve(ctx.home);
  if (p === home || inside(home, p)) throw new Error("Choose a project folder inside your home folder, not the home folder itself.");
  if (p === forgePaths(ctx).root || inside(p, forgePaths(ctx).root)) throw new Error("This folder belongs to Kitroom.");
}

/** Folders holding one file per app-managed item. Files here may be created and deleted. */
export function writableRoots(ctx: PathContext): string[] {
  const scope = isProject(ctx) ? "project" : "global";
  const claude = claudePaths(ctx)[scope];
  const codex = codexPaths(ctx)[scope];
  return [claude.agentsDir, claude.skillsDir, codex.agentsDir, codex.skillsDir, claude.outputStylesDir];
}

/**
 * Command folders. Kitroom never generates files here; it only deletes a command
 * the user moved into a skill (and restores it on undo).
 */
export function retirableRoots(ctx: PathContext): string[] {
  if (isProject(ctx)) return [claudePaths(ctx).project.commandsDir];
  return [claudePaths(ctx).global.commandsDir, codexPaths(ctx).global.promptsDir];
}

/** Individual shared files Kitroom may update (never delete). */
export function writableFiles(ctx: PathContext): string[] {
  if (isProject(ctx)) {
    const claude = claudePaths(ctx).project;
    const codex = codexPaths(ctx).project;
    return [claude.rulesFile, codex.rulesFile, codex.config, claude.mcpJson, claude.settings, claude.localSettings, codex.hooks, codex.kitroomRules];
  }
  const claude = claudePaths(ctx).global;
  const codex = codexPaths(ctx).global;
  return [claude.rulesFile, codex.rulesFile, codex.config, claude.settings, claude.keybindings, codex.hooks, codex.kitroomRules];
}

/** Shared files rulesync merges MCP into: the real file is staged first so other keys survive. */
function mcpMergedFiles(ctx: PathContext): string[] {
  return isProject(ctx) ? [codexPaths(ctx).project.config, claudePaths(ctx).project.mcpJson] : [codexPaths(ctx).global.config];
}

/** Every shared file rulesync merges into (MCP files and Claude Code settings.json). */
function mergedFiles(ctx: PathContext): string[] {
  return [...mcpMergedFiles(ctx), claudeSettingsPath(ctx)];
}

/** Folders inside writable roots that belong to someone else (e.g. claude.ai synced skills). */
export function protectedDirs(ctx: PathContext): string[] {
  return isProject(ctx) ? [] : [claudePaths(ctx).global.syncedSkillsDir];
}

export function assertWritable(ctx: PathContext, path: string): void {
  assertProjectAllowed(ctx);
  const abs = resolve(path);
  if (abs !== path) throw new Error(`refusing non-normalized path: ${path}`);
  if (isSensitive(abs)) throw new Error(`refusing to write credential file: ${abs}`);
  const ok =
    writableFiles(ctx).includes(abs) || [...writableRoots(ctx), ...retirableRoots(ctx)].some((root) => inside(abs, root));
  if (!ok) throw new Error(`refusing to write outside tool config folders: ${abs}`);
  if (protectedDirs(ctx).some((dir) => abs === dir || inside(abs, dir))) {
    throw new Error(`refusing to write into a folder managed by another app: ${abs}`);
  }
}

const isItemFile = (ctx: PathContext, path: string) => writableRoots(ctx).some((root) => inside(path, root));

/**
 * After removing a file, removes its now-empty parent folders up to (not
 * including) the writable root, e.g. ~/.claude/skills/<name>/.
 */
async function removeEmptyParents(ctx: PathContext, file: string): Promise<void> {
  const roots = [...writableRoots(ctx), ...retirableRoots(ctx)];
  let dir = dirname(file);
  while (roots.some((root) => inside(dir, root))) {
    try {
      await rmdir(dir); // fails unless empty
    } catch {
      return;
    }
    dir = dirname(dir);
  }
}

// ---------------------------------------------------------------------------
// preview

export async function preview(ctx: PathContext, runners: PipelineRunners): Promise<ChangeSet> {
  assertProjectAllowed(ctx);
  await ensureForgeDirs(ctx);
  const project = isProject(ctx);
  const forge = forgePaths(ctx);
  const codex = codexPaths(ctx)[project ? "project" : "global"];
  // rulesync writes paths relative to the user's home (global) or the project folder.
  const realRoot = project ? ctx.project : ctx.home;
  const state = await readState(ctx);
  const [agents, skills, rule, mcp, permissions, hooks, general, outputStyles, keybindings, codexGeneral, codexHooks, codexRules, localOff] = await Promise.all([
    listAgents(ctx),
    listSkills(ctx),
    readManagedRule(ctx),
    readManagedMcp(ctx),
    readManagedPermissions(ctx),
    readStoredHooks(ctx),
    readStoredGeneral(ctx),
    readStoredOutputStyles(ctx),
    readStoredKeybindings(ctx),
    readCodexGeneral(ctx),
    readStoredCodexHooks(ctx),
    readCodexRules(ctx),
    readStoredLocal(ctx),
  ]);

  const features: string[] = [];
  if (agents.length) features.push("subagents");
  if (skills.length) features.push("skills");
  if (rule) features.push("rules");
  if (mcp) features.push("mcp");
  const runs: { targets: string[]; features: string[]; inputRoot?: string }[] = [];
  // Codex gets some MCP servers in another shape (`NAME = ${NAME}` env → env_vars, see
  // mcp-env.ts): MCP then runs separately for Codex from its own staged mcp.jsonc.
  const codexMcp = mcp?.filter((s) => s.targets.includes("codex")).map((s) => [s.name, codexRulesyncEntry(s)] as const) ?? [];
  const codexMcpDiffers = codexMcp.some(([, e]) => e !== null);
  const allTargets = WRITABLE_AGENT_TOOLS.map((t) => RULESYNC_TARGET[t]);
  if (codexMcpDiffers) {
    const rest = features.filter((f) => f !== "mcp");
    if (rest.length) runs.push({ targets: allTargets, features: rest });
    const others = WRITABLE_AGENT_TOOLS.filter((t) => t !== "codex").map((t) => RULESYNC_TARGET[t]);
    if (others.length) runs.push({ targets: others, features: ["mcp"] });
    runs.push({ targets: [RULESYNC_TARGET.codex], features: ["mcp"], inputRoot: "codex-mcp" });
  } else if (features.length) runs.push({ targets: allTargets, features });
  // Claude Code only (see permissions.ts).
  if (permissions) runs.push({ targets: [RULESYNC_TARGET.claude], features: ["permissions"] });
  const settingsPath = claudeSettingsPath(ctx);

  // Generate into a staging home that rulesync treats as "~" (and a staging
  // project folder in project scope). Nothing real is written here.
  const stagingRoot = await mkdtemp(join(tmpdir(), "kitroom-stage-"));
  try {
    const stagingHome = join(stagingRoot, "home");
    const work = join(stagingRoot, "work");
    const stagingOut = project ? join(stagingRoot, "project") : stagingHome;
    await mkdir(stagingHome);
    await mkdir(work);
    if (project) await mkdir(stagingOut);

    let outputs: string[] = [];
    if (codexMcpDiffers && mcp) {
      const codexSource = join(stagingRoot, "codex-mcp");
      const entries = new Map(codexMcp.filter(([, e]) => e !== null) as [string, Record<string, unknown>][]);
      const mcpServers = Object.fromEntries(mcp.map((s) => [s.name, entries.get(s.name) ?? toRulesyncEntry(s)]));
      await mkdir(codexSource);
      await writeFile(join(codexSource, "mcp.jsonc"), `${JSON.stringify({ mcpServers }, null, 2)}\n`, { mode: 0o600 });
      for (const run of runs) if (run.inputRoot) run.inputRoot = join(stagingRoot, run.inputRoot);
    }
    if (runs.length > 0) {
      // rulesync merges into shared files: give it the real ones so other keys survive.
      const staged = [...(mcp ? mcpMergedFiles(ctx) : []), ...(permissions ? [settingsPath] : [])];
      for (const real of staged) {
        if ((await readOrNull(real)) === null) continue;
        const copy = resolve(stagingOut, relative(realRoot, real));
        await mkdir(dirname(copy), { recursive: true });
        await copyFile(real, copy);
      }
      const resultPath = join(stagingRoot, "result.json");
      const job = {
        stagingRoot,
        stagingHome,
        inputRoot: forge.source,
        runs,
        global: !project,
        outputRoot: stagingOut,
      };
      await runners.worker({
        cwd: project ? stagingOut : work,
        env: {
          KITROOM_JOB: JSON.stringify(job),
          KITROOM_RESULT: resultPath,
          HOME: stagingHome,
          HOME_DIR: stagingHome,
          USERPROFILE: stagingHome,
          XDG_CONFIG_HOME: join(stagingHome, ".config"),
          PATH: process.env.PATH ?? "",
        },
      });
      outputs = (JSON.parse(await readFile(resultPath, "utf8")) as { outputs: string[] }).outputs;
    }

    const claudeUserJson = claudePaths(ctx).global.userJson;
    const merged = new Set(mergedFiles(ctx));
    const changes: Change[] = [];
    const produced = new Set<string>();
    let removedRules: string[] = [];
    let generatedSettings: string | null = null;

    for (const rel of outputs) {
      const staged = resolve(stagingOut, rel);
      if (!inside(staged, stagingOut)) throw new Error(`rulesync produced a path outside the staging folder: ${rel}`);
      const path = resolve(realRoot, rel);
      // Claude Code user MCP is applied through its CLI, never by writing ~/.claude.json.
      if (path === claudeUserJson) continue;
      // settings.json is built below from permissions and hooks together.
      if (path === settingsPath) {
        generatedSettings = await readFile(staged, "utf8");
        continue;
      }
      assertWritable(ctx, path);
      produced.add(path);

      let after = await readFile(staged, "utf8");
      const before = await readOrNull(path);
      // Same frontmatter values and body, only formatted differently (key order, quotes):
      // keep the user's file as it is instead of rewriting it.
      if (before !== null && before !== after && isItemFile(ctx, path) && sameMarkdown(before, after)) after = before;
      if (before === null && after.trim() === "") continue; // nothing worth creating
      const beforeHash = before === null ? null : sha256(before);
      const isMerged = merged.has(path);
      changes.push({
        path,
        action: before === null ? "create" : before === after ? "unchanged" : "modify",
        before,
        after,
        beforeHash,
        unmanagedOverwrite: !isMerged && before !== null && before !== after && state.managed[path] !== beforeHash,
        merged: isMerged,
      });
    }

    // Claude Code output styles: the stored files, written exactly (see claude-output-styles.ts).
    const stylesDir = outputStylesDir(ctx);
    for (const [id, after] of outputStyles ?? []) {
      const path = join(stylesDir, `${id}.md`);
      assertWritable(ctx, path);
      produced.add(path);
      const before = await readOrNull(path);
      const beforeHash = before === null ? null : sha256(before);
      const kept = before !== null && before !== after && sameMarkdown(before, after) ? before : after;
      changes.push({
        path,
        action: before === null ? "create" : before === kept ? "unchanged" : "modify",
        before,
        after: kept,
        beforeHash,
        unmanagedOverwrite: before !== null && before !== kept && state.managed[path] !== beforeHash,
        merged: false,
      });
    }

    // Claude Code keybindings (global only): the stored file, written as a whole.
    if (keybindings) {
      const path = keybindingsFile(ctx);
      assertWritable(ctx, path);
      const before = await readOrNull(path);
      const after = buildKeybindings(before, keybindings);
      if (after !== null) {
        produced.add(path);
        changes.push({
          path,
          action: before === null ? "create" : before === after ? "unchanged" : "modify",
          before,
          after,
          beforeHash: before === null ? null : sha256(before),
          unmanagedOverwrite: before !== null && before !== after && state.managed[path] !== sha256(before),
          merged: false,
        });
      }
    }

    // Codex config.toml: only the top-level `model` line changes, on top of
    // rulesync's MCP output when there is one (see codex-general.ts).
    if (codexGeneral) {
      const path = codex.config;
      assertWritable(ctx, path);
      const existing = changes.find((c) => c.path === path);
      if (existing) {
        existing.after = setCodexModel(existing.after, codexGeneral.model);
        existing.action = existing.before === null ? "create" : existing.before === existing.after ? "unchanged" : "modify";
      } else {
        const before = await readOrNull(path);
        const after = setCodexModel(before, codexGeneral.model);
        if (before !== null || after !== "") {
          produced.add(path);
          changes.push({
            path,
            action: before === null ? "create" : before === after ? "unchanged" : "modify",
            before,
            after,
            beforeHash: before === null ? null : sha256(before),
            unmanagedOverwrite: false,
            merged: true,
          });
        }
      }
    }

    // Codex hooks.json: only `hooks` changes (codex-hooks.ts).
    let newCodexHookCommands: { event: string; command: string }[] = [];
    if (codexHooks) {
      const path = codex.hooks;
      assertWritable(ctx, path);
      const before = await readOrNull(path);
      let after: string | null;
      try {
        after = buildCodexHooksFile(before, codexHooks);
      } catch (e) {
        throw new Error(`Could not read ${path}: ${(e as Error).message}`);
      }
      if (after !== null) {
        produced.add(path);
        newCodexHookCommands = changedHookCommands(before === null ? {} : (JSON.parse(before) as { hooks?: unknown }).hooks, codexHooks);
        changes.push({
          path,
          action: before === null ? "create" : before === after ? "unchanged" : "modify",
          before,
          after,
          beforeHash: before === null ? null : sha256(before),
          unmanagedOverwrite: false,
          merged: true,
        });
      }
    }

    // Codex exec policy rules: one file Kitroom owns (codex-rules.ts). With no
    // rules left, the file Kitroom wrote is removed unless edited since.
    let newCodexAllow: string[] = [];
    if (codexRules) {
      const path = codex.kitroomRules;
      assertWritable(ctx, path);
      const before = await readOrNull(path);
      const after = renderCodexRules(codexRules);
      if (after !== null) {
        produced.add(path);
        newCodexAllow = newAllowRules(state.managed[path] && before !== null && sha256(before) === state.managed[path] ? parseKitroomRules(before) : [], codexRules);
        changes.push({
          path,
          action: before === null ? "create" : before === after ? "unchanged" : "modify",
          before,
          after,
          beforeHash: before === null ? null : sha256(before),
          unmanagedOverwrite: before !== null && before !== after && state.managed[path] !== sha256(before),
          merged: false,
        });
      } else if (before !== null && state.managed[path] === sha256(before)) {
        changes.push({ path, action: "delete", before, after: null, beforeHash: state.managed[path]!, unmanagedOverwrite: false, merged: false });
      }
    }

    // Claude Code settings.json: only the permission lists and `hooks` change;
    // everything else stays as the user wrote it (see claude-settings.ts).
    let newHookCommands: { event: string; command: string }[] = [];
    let settingsChanged = false;
    if (permissions || hooks || general) {
      assertWritable(ctx, settingsPath);
      const before = await readOrNull(settingsPath);
      if (permissions && generatedSettings === null) throw new Error("rulesync did not produce Claude Code settings.json");
      const after = buildClaudeSettings(before, {
        permissions: permissions ? permissionListsOf(generatedSettings!) : undefined,
        hooks: hooks ?? undefined,
        general: general ?? undefined,
      });
      if (after !== null) {
        produced.add(settingsPath);
        if (permissions) removedRules = removedPermissions(before, after);
        if (hooks) newHookCommands = changedHookCommands(before === null ? {} : (JSON.parse(before) as { hooks?: unknown }).hooks, hooks);
        // The status line command also runs on its own: listed with the hook commands.
        const statusCommand = general?.statusLine?.command;
        if (statusCommand && statusLineFrom(before === null ? undefined : (JSON.parse(before) as { statusLine?: unknown }).statusLine)?.command !== statusCommand) {
          newHookCommands.push({ event: "statusLine", command: statusCommand });
        }
        settingsChanged = before !== after;
        changes.push({
          path: settingsPath,
          action: before === null ? "create" : before === after ? "unchanged" : "modify",
          before,
          after,
          beforeHash: before === null ? null : sha256(before),
          unmanagedOverwrite: false,
          merged: true,
        });
      }
    }

    // Claude Code settings.local.json (project only): just skillOverrides "off"
    // entries and disabledMcpjsonServers (see claude-local.ts).
    if (localOff) {
      const path = claudeLocalFile(ctx);
      assertWritable(ctx, path);
      const before = await readOrNull(path);
      const after = buildLocalSettings(before, localOff);
      if (after !== null) {
        produced.add(path);
        changes.push({
          path,
          action: before === null ? "create" : before === after ? "unchanged" : "modify",
          before,
          after,
          beforeHash: before === null ? null : sha256(before),
          unmanagedOverwrite: false,
          merged: true,
        });
      }
    }

    // Item files Kitroom wrote earlier that are no longer produced → remove them,
    // unless the user edited them since. Shared files are never deleted.
    for (const [path, hash] of Object.entries(state.managed)) {
      if (produced.has(path) || !isItemFile(ctx, path)) continue;
      // Output styles no longer managed: their files stay.
      if (outputStyles === null && inside(path, outputStylesDir(ctx))) continue;
      assertWritable(ctx, path);
      const before = await readOrNull(path);
      if (before === null || sha256(before) !== hash) continue;
      changes.push({ path, action: "delete", before, after: null, beforeHash: hash, unmanagedOverwrite: false, merged: false });
    }

    // A tool taken out of the rule's targets would keep reading the CLAUDE.md /
    // AGENTS.md Kitroom wrote: remove it like an item file, unless edited since.
    // When the rule is no longer managed at all, the files stay.
    if (rule) {
      const scope = project ? "project" : "global";
      const ruleFiles: [ToolId, string][] = [
        ["claude", claudePaths(ctx)[scope].rulesFile],
        ["codex", codex.rulesFile],
      ];
      for (const [tool, path] of ruleFiles) {
        const hash = state.managed[path];
        if (rule.targets.includes(tool) || produced.has(path) || !hash) continue;
        assertWritable(ctx, path);
        const before = await readOrNull(path);
        if (before === null || sha256(before) !== hash) continue;
        changes.push({ path, action: "delete", before, after: null, beforeHash: hash, unmanagedOverwrite: false, merged: false });
      }
    }

    // Commands moved into skills: delete the original while the skill still exists
    // for that tool and the file is exactly as it was when moved.
    const movedPaths: string[] = [];
    for (const r of await readRetired(ctx)) {
      if (produced.has(r.path) || changes.some((c) => c.path === r.path)) continue;
      if (!skills.some((s) => s.name === r.skill && s.targets.includes(r.tool))) continue;
      assertWritable(ctx, r.path);
      const before = await readOrNull(r.path);
      if (before === null || sha256(before) !== r.hash) continue;
      changes.push({ path: r.path, action: "delete", before, after: null, beforeHash: r.hash, unmanagedOverwrite: false, merged: false });
      movedPaths.push(r.path);
    }
    changes.sort((a, b) => a.path.localeCompare(b.path));
    // Files Kitroom wrote that were edited outside since: say so instead of "not created by Kitroom".
    for (const c of changes) {
      if (c.action === "unchanged" || !editedOutside(ctx, state, c.path, c.before)) continue;
      c.externalEdit = true;
      c.unmanagedOverwrite = false;
    }

    // MCP: Claude Code user scope through its CLI (project scope is the .mcp.json file),
    // plus warnings for servers that would disappear.
    const commands = mcp && !project ? await planClaudeMcp(ctx, mcp) : [];
    const warnings: Warning[] = [];
    if (mcp) {
      const known = new Set(mcp.map((s) => s.name));
      const claudeReal = project
        ? Object.keys(parseJsonObject(await readOrNull(claudePaths(ctx).project.mcpJson)).mcpServers ?? {})
        : commands.filter((c) => c.unmanaged).map((c) => c.name);
      const claudeUnmanaged = claudeReal.filter((n) => !known.has(n));
      if (claudeUnmanaged.length) warnings.push({ kind: "unmanaged-mcp", tool: "claude", names: claudeUnmanaged });

      const { parse } = await import("smol-toml");
      const text = await readOrNull(codex.config);
      let real: string[] = [];
      try {
        real = Object.keys(((text ? parse(text) : {}) as { mcp_servers?: object }).mcp_servers ?? {});
      } catch {
        // unparsable config: the diff shows it
      }
      const codexUnmanaged = real.filter((n) => !known.has(n));
      if (codexUnmanaged.length) warnings.push({ kind: "unmanaged-mcp", tool: "codex", names: codexUnmanaged });

      const mcpFiles = new Set(mcpMergedFiles(ctx));
      if (project && changes.some((c) => mcpFiles.has(c.path) && c.action !== "unchanged")) {
        warnings.push({ kind: "project-mcp" });
        const literal = mcp.filter(mcpHasLiteralSecret).map((s) => s.name);
        if (literal.length) warnings.push({ kind: "project-mcp-secrets", names: literal });
      }
    }

    // Codex drops some settings: list them for items whose Codex output changes.
    const changing = new Set(changes.filter((c) => c.action !== "unchanged").map((c) => c.path));
    const lossy: LossyItem[] = [];
    for (const a of agents) {
      const fields = agentLoss(a);
      if (fields.length && changing.has(join(codex.agentsDir, `${a.name}.toml`))) lossy.push({ type: "agent", name: a.name, fields });
    }
    for (const s of skills) {
      const fields = skillLoss(s);
      if (fields.length && changing.has(join(codex.skillsDir, s.name, "SKILL.md"))) lossy.push({ type: "skill", name: s.name, fields });
    }
    if (changing.has(codex.config)) {
      for (const m of mcp ?? []) {
        const fields = mcpLoss(m);
        if (fields.length) lossy.push({ type: "mcp", name: m.name, fields });
      }
    }
    if (rule && changing.has(codex.rulesFile)) {
      const fields = ruleLoss(rule);
      if (fields.length) lossy.push({ type: "rule", name: "AGENTS.md", fields });
    }
    if (lossy.length) warnings.push({ kind: "codex-lossy", items: lossy });

    if (movedPaths.length) warnings.push({ kind: "moved-commands", paths: movedPaths.sort() });
    if (removedRules.length) warnings.push({ kind: "removed-permissions", entries: removedRules });
    if (newHookCommands.length) warnings.push({ kind: "hook-commands", commands: newHookCommands, project });
    if (newCodexHookCommands.length) warnings.push({ kind: "codex-hook-commands", commands: newCodexHookCommands, project });
    if (newCodexAllow.length) warnings.push({ kind: "codex-allow-rules", commands: newCodexAllow, project });
    if (settingsChanged && general?.defaultMode && ["bypassPermissions", "dontAsk"].includes(general.defaultMode)) {
      warnings.push({ kind: "permission-mode", mode: general.defaultMode });
    }
    if (settingsChanged && project && literalEnvNames(general?.env).length) {
      warnings.push({ kind: "project-settings-env", names: literalEnvNames(general?.env) });
    }

    // Tokens in well-known formats newly written into files. Globally, settings.json and
    // config.toml hold MCP / env secrets on purpose; every project file may be committed.
    const shared = sharedFiles(ctx);
    const secretHome = new Set(project ? [] : [shared.settings, shared.codexConfig]);
    const tokenFiles = changes
      .filter((c) => c.action !== "unchanged" && c.after !== null && !secretHome.has(c.path))
      .map((c) => ({ path: c.path, kinds: newTokens(c.before, c.after!) }))
      .filter((f) => f.kinds.length);
    if (tokenFiles.length) warnings.push({ kind: "hardcoded-tokens", files: tokenFiles });
    if (project && changing.size) {
      const envFiles = await unignoredEnvFiles(ctx.project);
      if (envFiles.length) warnings.push({ kind: "env-not-ignored", files: envFiles });
    }

    if (rule?.targets.includes("codex") && (await readOrNull(codex.overrideRulesFile)) !== null) {
      warnings.push({ kind: "codex-rule-override", path: codex.overrideRulesFile });
    }

    const pendingCommands = commands.some((c) => c.action !== "unchanged");
    return {
      id: newApplyId(),
      createdAt: new Date().toISOString(),
      changes,
      commands,
      warnings,
      blocked: pendingCommands && !runners.claude ? (runners.claudeUnavailable ?? "not-found") : undefined,
      reload: sessionReloadKinds(ctx, changes, commands),
    };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}

function parseJsonObject(text: string | null): { mcpServers?: Record<string, unknown> } {
  try {
    const v = text ? JSON.parse(text) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** A value written as-is (not an environment reference like ${TOKEN}). */
function newApplyId(): string {
  // Sortable by time, unique, file-name safe.
  return `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
}

// ---------------------------------------------------------------------------
// apply

export async function apply(ctx: PathContext, set: ChangeSet, runners: Pick<PipelineRunners, "claude">): Promise<ApplyManifest> {
  assertProjectAllowed(ctx);
  const pending = set.changes.filter((c) => c.action !== "unchanged");
  const commands = set.commands.filter((c) => c.action !== "unchanged");
  if (set.blocked) throw new Error(`Claude Code CLI cannot be used (${set.blocked}).`);
  if (commands.length && !runners.claude) throw new Error("Claude Code CLI is not available.");
  for (const c of pending) assertWritable(ctx, c.path);

  // Refuse if anything changed since the preview.
  const conflicts: string[] = [];
  for (const c of pending) {
    const now = await readOrNull(c.path);
    if ((now === null ? null : sha256(now)) !== c.beforeHash) conflicts.push(c.path);
  }
  if (commands.length) {
    const current = await currentClaudeServers(ctx);
    for (const c of commands) if (!sameDef(current.get(c.name) ?? null, c.before)) conflicts.push(`Claude Code MCP "${c.name}"`);
  }
  if (conflicts.length) throw new ConflictError(conflicts);

  // Backups may contain secrets (MCP config): user-only permissions.
  const dir = join(forgePaths(ctx).backups, set.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const state = await readState(ctx);

  // Back up everything first, then write.
  const entries: ManifestEntry[] = [];
  for (const [i, c] of pending.entries()) {
    let backup: string | null = null;
    if (c.before !== null) {
      backup = `${String(i).padStart(3, "0")}.bak`;
      await writeFileAtomic(join(dir, backup), c.before, 0o600);
    }
    let written: string | null = null;
    if (c.after !== null) {
      written = `${String(i).padStart(3, "0")}.new`;
      await writeFileAtomic(join(dir, written), c.after, 0o600);
    }
    entries.push({
      path: c.path,
      action: c.action as ManifestEntry["action"],
      beforeHash: c.beforeHash,
      afterHash: c.after === null ? null : sha256(c.after),
      backup,
      written,
      previouslyManaged: state.managed[c.path] ?? null,
    });
  }
  const commandEntries: CommandEntry[] = commands.map((c) => ({ tool: c.tool, name: c.name, before: c.before, after: c.after }));
  const manifest: ApplyManifest = { id: set.id, createdAt: new Date().toISOString(), entries, commands: commandEntries };
  await writeFileAtomic(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), 0o600);

  const doneFiles: Change[] = [];
  const doneCommands: CommandEntry[] = [];
  try {
    for (const c of pending) {
      if (c.action === "delete") {
        await unlink(c.path);
        await removeEmptyParents(ctx, c.path);
      } else await writeFileAtomic(c.path, c.after!);
      doneFiles.push(c);
    }
    for (const c of commandEntries) {
      await runClaudeChange(runners.claude!, c.name, c.before, c.after);
      doneCommands.push(c);
    }
  } catch (e) {
    // Roll back what was already done, newest first.
    const rollbackErrors: string[] = [];
    for (const c of doneCommands.reverse()) {
      await runClaudeChange(runners.claude!, c.name, c.after, c.before).catch((err: Error) => rollbackErrors.push(`${c.name}: ${err.message}`));
    }
    for (const c of doneFiles.reverse()) {
      try {
        if (c.before === null) {
          await rm(c.path, { force: true });
          await removeEmptyParents(ctx, c.path);
        } else await writeFileAtomic(c.path, c.before);
      } catch (err) {
        rollbackErrors.push(`${c.path}: ${(err as Error).message}`);
      }
    }
    if (rollbackErrors.length === 0) {
      await rm(dir, { recursive: true, force: true });
      throw e;
    }
    // Keep the backup so nothing is lost; the manifest lists what was there before.
    throw new Error(`${(e as Error).message}. Rolling back failed for: ${rollbackErrors.join("; ")}. Originals are kept in ${dir}.`);
  }

  for (const e of entries) {
    if (e.afterHash === null) delete state.managed[e.path];
    else state.managed[e.path] = e.afterHash;
  }
  // Unchanged files produced by this apply are owned too.
  for (const c of set.changes) if (c.action === "unchanged" && c.after !== null) state.managed[c.path] = sha256(c.after);
  // Shared files: remember the part Kitroom manages, to notice outside edits to it.
  for (const c of set.changes) {
    const parts = c.after === null ? null : managedPartsHash(ctx, c.path, c.after);
    if (parts === null) delete state.parts[c.path];
    else state.parts[c.path] = parts;
  }
  await writeState(ctx, state);

  // A moved command is done once deleted; an undo brings the file back and keeps it.
  const retired = await readRetired(ctx);
  const deleted = new Set(entries.filter((e) => e.action === "delete").map((e) => e.path));
  const left = [];
  for (const r of retired) if (!deleted.has(r.path) && (await readOrNull(r.path)) !== null) left.push(r);
  if (left.length !== retired.length) await writeRetired(ctx, left);

  return manifest;
}

// ---------------------------------------------------------------------------
// undo & history

export interface UndoResult {
  restored: string[];
  /** Files / servers changed by the user after the apply; left as they are. */
  skipped: string[];
}

async function readManifest(ctx: PathContext, id: string): Promise<ApplyManifest> {
  if (!/^[0-9A-Za-z-]+$/.test(id)) throw new Error("invalid apply id");
  return JSON.parse(await readFile(join(forgePaths(ctx).backups, id, "manifest.json"), "utf8")) as ApplyManifest;
}

export async function undo(ctx: PathContext, id: string, runners: Pick<PipelineRunners, "claude">): Promise<UndoResult> {
  const manifest = await readManifest(ctx, id);
  if (manifest.undoneAt) throw new Error("This apply was already undone.");
  const dir = join(forgePaths(ctx).backups, id);
  const state = await readState(ctx);
  const result: UndoResult = { restored: [], skipped: [] };

  const commands = manifest.commands ?? [];
  if (commands.length) {
    if (!runners.claude) throw new Error("Claude Code CLI is not available to undo MCP changes.");
    const current = await currentClaudeServers(ctx);
    for (const c of [...commands].reverse()) {
      const label = `Claude Code MCP "${c.name}"`;
      if (!sameDef(current.get(c.name) ?? null, c.after)) {
        result.skipped.push(label);
        continue;
      }
      await runClaudeChange(runners.claude, c.name, c.after, c.before);
      result.restored.push(label);
    }
  }

  for (const e of [...manifest.entries].reverse()) {
    assertWritable(ctx, e.path);
    const now = await readOrNull(e.path);
    const nowHash = now === null ? null : sha256(now);
    if (nowHash !== e.afterHash) {
      result.skipped.push(e.path);
      continue;
    }
    let restored: string | null = null;
    if (e.backup === null) {
      await rm(e.path, { force: true });
      await removeEmptyParents(ctx, e.path);
    } else {
      restored = await readFile(join(dir, e.backup), "utf8");
      await writeFileAtomic(e.path, restored);
    }

    if (e.previouslyManaged === null) delete state.managed[e.path];
    else state.managed[e.path] = e.previouslyManaged;
    // The restored text is what Kitroom wrote before only if the hashes match.
    const parts = restored !== null && e.previouslyManaged === sha256(restored) ? managedPartsHash(ctx, e.path, restored) : null;
    if (parts === null) delete state.parts[e.path];
    else state.parts[e.path] = parts;
    result.restored.push(e.path);
  }

  await writeState(ctx, state);
  manifest.undoneAt = new Date().toISOString();
  await writeFileAtomic(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), 0o600);
  return result;
}

export async function history(ctx: PathContext): Promise<ApplyManifest[]> {
  const out: ApplyManifest[] = [];
  for (const id of await listBackupIds(ctx)) {
    try {
      out.push(await readManifest(ctx, id));
    } catch {
      // Incomplete or foreign folder: ignore.
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// timeline (#42)

export interface ApplyDetailFile {
  path: string;
  action: ManifestEntry["action"];
  /** Masked like the preview. */
  before: string | null;
  after: string | null;
  /** The written content is no longer known (older backup and the file changed since). */
  afterUnknown?: boolean;
}

export interface ApplyDetail {
  id: string;
  createdAt: string;
  undoneAt?: string;
  files: ApplyDetailFile[];
  commands: { name: string; before: ClaudeMcpDef | null; after: ClaudeMcpDef | null }[];
}

/** What one apply changed, file by file, masked for display. */
export async function applyDetail(ctx: PathContext, id: string): Promise<ApplyDetail> {
  const m = await readManifest(ctx, id);
  const dir = join(forgePaths(ctx).backups, id);
  const files: ApplyDetailFile[] = [];
  for (const e of m.entries) {
    const before = e.backup ? await readOrNull(join(dir, e.backup)) : null;
    let after: string | null = null;
    let afterUnknown = false;
    if (e.afterHash !== null) {
      if (e.written) after = await readOrNull(join(dir, e.written));
      else {
        // Older backups kept only the hash: the file itself still has it if untouched.
        const now = await readOrNull(e.path);
        if (now !== null && sha256(now) === e.afterHash) after = now;
      }
      afterUnknown = after === null;
    }
    const mask = maskerFor(e.path) ?? ((t: string | null) => t);
    files.push({ path: e.path, action: e.action, before: mask(before), after: mask(after), ...(afterUnknown ? { afterUnknown } : {}) });
  }
  const commands = (m.commands ?? []).map((c) => ({ name: c.name, before: maskClaudeDef(c.before), after: maskClaudeDef(c.after) }));
  return { id: m.id, createdAt: m.createdAt, ...(m.undoneAt ? { undoneAt: m.undoneAt } : {}), files, commands };
}

export interface RestoreResult extends UndoResult {
  /** Applies undone, newest first. */
  undone: string[];
}

/**
 * Back to the state right after apply `id`: every later apply that is not undone
 * yet is undone, newest first. Files edited since an apply are kept, as with undo.
 */
export async function restoreTo(ctx: PathContext, id: string, runners: Pick<PipelineRunners, "claude">): Promise<RestoreResult> {
  const target = await readManifest(ctx, id);
  const later = (await history(ctx))
    .filter((m) => !m.undoneAt && m.id !== id && m.createdAt > target.createdAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const result: RestoreResult = { undone: [], restored: [], skipped: [] };
  for (const m of later) {
    const r = await undo(ctx, m.id, runners);
    result.undone.push(m.id);
    result.restored.push(...r.restored);
    result.skipped.push(...r.skipped);
  }
  return result;
}

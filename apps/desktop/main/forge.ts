// IPC for app-managed items (agents, skills, commands moved into skills, global rule, MCP servers,
// Claude Code permissions, hooks, general settings and output styles):
// store, import, preview, apply, undo, history.
//
// The renderer never sends paths or file contents to write. It asks for a
// preview, gets back a masked copy with an id, and can only apply a preview
// the main process made. Secrets in MCP config never reach the renderer.
import { app, BrowserWindow, dialog, utilityProcess, type IpcMainInvokeEvent, ipcMain } from "electron";
import { writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { maskManagedMcp, type CodexExecRule, type ManagedAgent, type ManagedClaudeSettings, type ManagedCodexSettings, type ManagedHooks, type ManagedOutputStyle, type ManagedKeybindings, type ManagedMcpServer, type ManagedPermissions, type ManagedRule, type ManagedSkill } from "@kitroom/model";
import {
  apply,
  ConflictError,
  deleteAgent,
  deleteMcpServer,
  deleteSkill,
  displayChangeSet,
  history,
  applyDetail,
  restoreTo,
  importAgents,
  importGeneral,
  importCodexGeneral,
  readCodexGeneral,
  saveCodexGeneral,
  unmanageCodexGeneral,
  claudeHooksForCodex,
  importCodexHooks,
  readCodexHooks,
  saveCodexHooks,
  unmanageCodexHooks,
  readCodexRules,
  rulesFromClaude,
  saveCodexRules,
  startCodexRules,
  unmanageCodexRules,
  importOutputStyles,
  detectDrift,
  importKeybindings,
  readManagedKeybindings,
  saveManagedKeybindings,
  unmanageKeybindings,
  adoptDrift,
  buildBundle,
  bundleCandidates,
  commitBundleImport,
  parseBundle,
  planBundleImport,
  checkMcpServers,
  moveMcpSecretsToEnv,
  codexLoss,
  listImportConflicts,
  matchParity,
  deleteProfile,
  listProfiles,
  saveProfile,
  switchProfile,
  parityReport,
  readUsage,
  readPlugins,
  readAvailablePlugins,
  checkPluginAction,
  checkMarketplaceAction,
  checkAgainstReport,
  readPluginsHere,
  localState,
  saveLocal,
  unmanageLocal,
  itemPlaces,
  knownProjects,
  projectReach,
  reachNames,
  scan,
  runPluginAction,
  readPluginLog,
  undoPluginAction,
  canUndo,
  type ClaudeOutputRunner,
  type ParityKind,
  type ConflictKind,
  resolveImportConflict,
  listOutputStyles,
  saveOutputStyle,
  deleteOutputStyle,
  unmanageOutputStyles,
  importHooks,
  importMcp,
  importPermissions,
  importRule,
  importSkills,
  listAgents,
  listLegacyCommands,
  listSkills,
  moveCommand,
  preview,
  readManagedGeneral,
  readManagedHooks,
  readManagedMcp,
  readManagedPermissions,
  readManagedRule,
  saveAgent,
  saveManagedGeneral,
  saveManagedHooks,
  saveManagedPermissions,
  saveManagedRule,
  saveMcpServer,
  saveSkill,
  undo,
  unmanageGeneral,
  unmanageHooks,
  unmanageMcp,
  unmanagePermissions,
  unmanageRule,
  type BundleChoices,
  type BundleItemRef,
  type KitroomBundle,
  type ChangeSet,
  type ClaudeCliRunner,
  clearStandard,
  fetchGitBundle,
  gitRunner,
  planStandardPush,
  proposeStandard,
  pushStandard,
  readStandard,
  sameBundle,
  saveStandard,
  standardChoices,
  standardInfo,
  standardOrigins,
  standardReport,
  standardSecretValues,
  type PathContext,
  type StandardSource,
  type PipelineRunners,
  type WorkerRunner,
} from "@kitroom/adapters";
import { IPC, type ApplyResult, type WriteScope } from "../shared/api";
import { cliEnv, findCli, resolvedPath } from "./shell-env";
import { readSettings } from "./settings";

const here = dirname(fileURLToPath(import.meta.url));
const WORKER = join(here, "rulesync-worker.js");
const PREVIEW_TTL_MS = 10 * 60_000;
const CLI_TIMEOUT_MS = 60_000;
// Installing can clone a marketplace or plugin repository first.
const PLUGIN_TIMEOUT_MS = 5 * 60_000;

/** Runs rulesync in an Electron utility process (a separate Node process). */
const utilityRunner: WorkerRunner = ({ env, cwd }) =>
  new Promise((resolve, reject) => {
    const child = utilityProcess.fork(WORKER, [], { env, cwd, stdio: "pipe", serviceName: "Kitroom rulesync" });
    let stderr = "";
    child.stderr?.on("data", (d) => (stderr += d));
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`rulesync worker failed (exit ${code}): ${stderr.trim().slice(-500)}`)),
    );
  });

/** Runs the official Claude Code CLI found on PATH, or null if it is not installed. */
async function claudeRunner(): Promise<ClaudeCliRunner | null> {
  const binary = await findCli("claude");
  if (!binary) return null;
  const env = await cliEnv();
  return (args, stdin) =>
    new Promise((resolve, reject) => {
      const child = spawn(binary, args, {
        env,
        cwd: homedir(),
        stdio: ["pipe", "ignore", "pipe"],
        // npm installs a .cmd shim on Windows.
        shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(binary),
        windowsHide: true,
      });
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`claude ${args.slice(0, 2).join(" ")} timed out`));
      }, CLI_TIMEOUT_MS);
      child.stderr.on("data", (d) => (stderr += d));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        // Command name only: stdin may hold secrets and is never echoed.
        else reject(new Error(`claude ${args.slice(0, 3).join(" ")} failed (exit ${code}): ${stderr.trim().slice(-300)}`));
      });
      child.stdin.end(stdin ?? "");
    });
}

/** Runs a `claude` command in `cwd` and returns its stdout, or null without the CLI. */
async function claudeOutputRunner(cwd: string, timeoutMs = CLI_TIMEOUT_MS): Promise<ClaudeOutputRunner | null> {
  const binary = await findCli("claude");
  if (!binary) return null;
  const env = await cliEnv();
  return (args) =>
    new Promise((resolve, reject) => {
      const child = spawn(binary, args, {
        env,
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(binary),
        windowsHide: true,
      });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`claude ${args.slice(0, 3).join(" ")} timed out`));
      }, timeoutMs);
      child.stdout.on("data", (d) => {
        if (stdout.length < 4 * 1024 * 1024) stdout += d;
      });
      child.stderr.on("data", (d) => (stderr += d));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        // `--json` commands print their result line even when they fail.
        else reject(Object.assign(new Error(`claude ${args.slice(0, 3).join(" ")} failed (exit ${code}): ${stderr.trim().slice(-300)}`), { stdout }));
      });
    });
}

async function runners(): Promise<PipelineRunners> {
  // Claude Code refuses `mcp add-json -` (stdin) when run from inside a Claude Code
  // session, because its own permission prompt could not be shown. Respect that:
  // do not try, and tell the user to launch Kitroom normally.
  if (process.env.CLAUDECODE) return { worker: utilityRunner, claude: null, claudeUnavailable: "inside-session" };
  const claude = await claudeRunner();
  return { worker: utilityRunner, claude, claudeUnavailable: claude ? undefined : "not-found" };
}

/**
 * Where managed items are written. The renderer only chooses "global" or
 * "project"; the project folder is the one the main process is showing.
 */
let writeScope: WriteScope = "global";
let currentProject: () => string | null = () => null;

function ctx(): PathContext {
  if (writeScope === "global") return { home: homedir(), project: "", env: process.env };
  const project = currentProject();
  if (!project) throw new Error("Choose a project first.");
  return { home: homedir(), project, env: process.env };
}

/** Previews made by the main process, by id (unmasked), with the scope they were made for. */
const previews = new Map<string, { set: ChangeSet; ctx: PathContext; at: number }>();

export function registerForgeIpc(trusted: (event: IpcMainInvokeEvent) => boolean, project: () => string | null): void {
  currentProject = project;
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R>) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!trusted(event)) throw new Error("untrusted sender");
      return fn(...(args as A));
    });

  handle(IPC.setWriteScope, async (scope: unknown) => {
    if (scope !== "global" && scope !== "project") throw new Error("unknown scope");
    if (scope === "project" && !currentProject()) throw new Error("Choose a project first.");
    writeScope = scope;
    return writeScope;
  });

  handle(IPC.listAgents, () => listAgents(ctx()));
  handle(IPC.importAgents, () => importAgents(ctx()));
  handle(IPC.saveAgent, (agent: ManagedAgent, previousName?: string) => saveAgent(ctx(), agent, previousName));
  handle(IPC.deleteAgent, (name: string) => deleteAgent(ctx(), name));

  handle(IPC.listSkills, () => listSkills(ctx()));
  handle(IPC.importSkills, () => importSkills(ctx()));
  handle(IPC.saveSkill, (skill: ManagedSkill, previousName?: string) => saveSkill(ctx(), skill, previousName));
  handle(IPC.deleteSkill, (name: string) => deleteSkill(ctx(), name));
  handle(IPC.listCommands, () => listLegacyCommands(ctx()));
  // Tool + name only: the main process finds the file itself.
  handle(IPC.moveCommand, (tool: "claude" | "codex", name: string, removeOriginal: boolean) =>
    moveCommand(ctx(), tool, String(name), removeOriginal === true),
  );

  handle(IPC.getRule, () => readManagedRule(ctx()));
  handle(IPC.saveRule, (rule: ManagedRule) => saveManagedRule(ctx(), rule));
  handle(IPC.importRule, () => importRule(ctx()));
  handle(IPC.unmanageRule, () => unmanageRule(ctx()));

  // MCP values are masked on the way out; saveMcpServer restores masked values on the way in.
  handle(IPC.listMcp, async () => {
    const list = await readManagedMcp(ctx());
    return list === null ? null : list.map(maskManagedMcp);
  });
  handle(IPC.saveMcp, async (server: ManagedMcpServer, previousName?: string) =>
    maskManagedMcp(await saveMcpServer(ctx(), server, previousName)),
  );
  handle(IPC.deleteMcp, (name: string) => deleteMcpServer(ctx(), name));
  handle(IPC.importMcp, () => importMcp(ctx()));
  handle(IPC.bundleCandidates, () => bundleCandidates(ctx()));
  const asRefs = (items: unknown): BundleItemRef[] => {
    if (!Array.isArray(items)) throw new Error("bad items");
    return items.filter((x): x is BundleItemRef => Boolean(x) && typeof x === "object" && typeof (x as BundleItemRef).kind === "string" && typeof (x as BundleItemRef).id === "string");
  };
  /** Saves a bundle where the user picks, in the main process only. */
  const saveBundleFile = async (bundle: KitroomBundle, title: string) => {
    const slug = bundle.name.replace(/[^A-Za-z0-9가-힣_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "kitroom-settings";
    const options = {
      title,
      defaultPath: join(app.getPath("downloads"), `${slug}.kitroom.json`),
      filters: [{ name: "Kitroom bundle", extensions: ["json"] }],
    };
    const win = BrowserWindow.getFocusedWindow();
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    await writeFile(result.filePath, `${JSON.stringify(bundle, null, 2)}\n`);
    return result.filePath;
  };
  handle(IPC.exportBundle, async (items: unknown, meta: unknown) => {
    const refs = asRefs(items);
    const m = meta && typeof meta === "object" ? (meta as { name?: unknown; description?: unknown }) : {};
    const bundle = await buildBundle(ctx(), refs, {
      name: typeof m.name === "string" ? m.name.slice(0, 200) : "",
      description: typeof m.description === "string" ? m.description.slice(0, 2000) : undefined,
    });
    return saveBundleFile(bundle, "Export settings bundle");
  });
  handle(IPC.proposeStandard, async (items: unknown) => saveBundleFile(await proposeStandard(ctx(), asRefs(items)), "Save proposed standard"));
  // Sending a new version to the standard's git repository (#29). The bundle stays here;
  // the renderer sees the diff text (secrets are already ${VAR} references) and confirms.
  const pushes = new Map<string, { bundle: KitroomBundle; ctx: PathContext }>();
  handle(IPC.planStandardPush, async (items: unknown) => {
    const c = ctx();
    const { plan, bundle } = await planStandardPush(c, asRefs(items));
    const id = randomUUID();
    pushes.clear();
    if (!plan.unchanged) pushes.set(id, { bundle, ctx: c });
    return { id, plan };
  });
  handle(IPC.pushStandard, async (id: unknown) => {
    const p = typeof id === "string" ? pushes.get(id) : undefined;
    if (!p) throw new Error("Prepare the new version again.");
    pushes.delete(id as string);
    // The user's own git, identity and credential setup; Kitroom reads none of them.
    return { commit: await pushStandard(p.ctx, p.bundle, gitRunner(await cliEnv())) };
  });
  // Bundles opened for import, with the scope they were opened in.
  const opened = new Map<string, { bundle: KitroomBundle; ctx: PathContext; standard: boolean; source?: StandardSource }>();
  const openedBundle = (id: unknown) => {
    const o = typeof id === "string" ? opened.get(id) : undefined;
    if (!o) throw new Error("Open the bundle again.");
    return o;
  };
  const asChoices = (v: unknown): BundleChoices => {
    const out: BundleChoices = {};
    if (v && typeof v === "object") {
      for (const [k, c] of Object.entries(v)) {
        if (c && typeof c === "object") out[k] = { include: (c as { include?: unknown }).include !== false, overwrite: (c as { overwrite?: unknown }).overwrite === true };
      }
    }
    return out;
  };
  /** Asks for a bundle file and keeps it for planning and importing. */
  const pickBundle = async (title: string, standard: boolean) => {
    const options = { title, properties: ["openFile" as const], filters: [{ name: "Kitroom bundle", extensions: ["json"] }] };
    const win = BrowserWindow.getFocusedWindow();
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const path = result.filePaths[0];
    if (result.canceled || !path) return null;
    const { stat: statFile, readFile: readFileText } = await import("node:fs/promises");
    if ((await statFile(path)).size > 20 * 1024 * 1024) throw new Error("This bundle is too large (over 20 MB).");
    const bundle = parseBundle(await readFileText(path, "utf8"));
    const c = ctx();
    const id = randomUUID();
    opened.clear();
    opened.set(id, { bundle, ctx: c, standard });
    return { id, bundle, ctx: c };
  };
  handle(IPC.openBundle, async () => {
    const o = await pickBundle("Import settings bundle", false);
    return o && { id: o.id, plan: await planBundleImport(o.ctx, o.bundle, {}) };
  });
  handle(IPC.openStandard, async () => {
    const o = await pickBundle("Choose the standard bundle", true);
    if (!o) return null;
    const choices = await standardChoices(o.ctx, o.bundle);
    return { id: o.id, choices, plan: await planBundleImport(o.ctx, o.bundle, choices) };
  });
  /** Keeps a bundle from git for the standard import dialog. */
  const openFromGit = async (c: PathContext, source: { url: string; path: string; ref?: string }) => {
    // The user's own git and credential setup; Kitroom reads neither.
    const { bundle, commit } = await fetchGitBundle(source, gitRunner(await cliEnv()));
    const id = randomUUID();
    opened.clear();
    const src: StandardSource = { kind: "git", url: source.url.trim(), path: source.path.trim().replace(/^\.\//, ""), ...(source.ref?.trim() ? { ref: source.ref.trim() } : {}), commit };
    opened.set(id, { bundle, ctx: c, standard: true, source: src });
    const choices = await standardChoices(c, bundle);
    return { bundle, value: { id, choices, plan: await planBundleImport(c, bundle, choices) } };
  };
  handle(IPC.openStandardFromGit, async (source: unknown) => {
    const v = (source && typeof source === "object" ? source : {}) as Record<string, unknown>;
    const str = (x: unknown) => (typeof x === "string" ? x : "");
    return (await openFromGit(ctx(), { url: str(v.url), path: str(v.path), ref: str(v.ref) })).value;
  });
  handle(IPC.checkStandardUpdate, async () => {
    const c = ctx();
    const current = await readStandard(c);
    if (!current || current.info.source.kind !== "git") throw new Error("This standard does not come from a git repository.");
    const { url, path, ref } = current.info.source;
    const { bundle, value } = await openFromGit(c, { url, path, ref });
    if (sameBundle(bundle, current.bundle)) {
      opened.delete(value.id);
      return { upToDate: true as const };
    }
    return value;
  });
  handle(IPC.standardInfo, () => standardInfo(ctx()));
  handle(IPC.standardReport, () => standardReport(ctx()));
  handle(IPC.standardOrigins, () => standardOrigins(ctx()));
  handle(IPC.clearStandard, () => clearStandard(ctx()));
  handle(IPC.planBundle, async (id: unknown, choices: unknown) => {
    const o = openedBundle(id);
    return planBundleImport(o.ctx, o.bundle, asChoices(choices));
  });
  handle(IPC.importBundle, async (id: unknown, choices: unknown, secrets: unknown, token: unknown) => {
    const o = openedBundle(id);
    const values: Record<string, string> = {};
    if (secrets && typeof secrets === "object") for (const [k, v] of Object.entries(secrets)) if (typeof v === "string" && v) values[k] = v;
    // Following a standard: values typed for its ${VAR} references earlier stay (main process only).
    const kept = o.standard ? await standardSecretValues(o.ctx, o.bundle) : {};
    const result = await commitBundleImport(o.ctx, o.bundle, asChoices(choices), { ...kept, ...values }, String(token));
    if (o.standard) await saveStandard(o.ctx, o.bundle, o.source ?? { kind: "file" });
    opened.delete(String(id));
    return result;
  });
  // Looks commands up on the login shell's PATH; only server names and problem kinds go back.
  handle(IPC.checkMcp, async () => {
    const c = ctx();
    const list = await readManagedMcp(c);
    if (!list) return [];
    return checkMcpServers(list, { PATH: await resolvedPath(), PATHEXT: process.env.PATHEXT, project: c.project });
  });
  // Values go to a user-only file; only variable names and field names come back.
  handle(IPC.moveMcpSecrets, async (name: string) => {
    if (process.platform === "win32") throw new Error("Not available on Windows yet.");
    return moveMcpSecretsToEnv(ctx(), String(name));
  });
  handle(IPC.codexLoss, () => codexLoss(ctx()));
  handle(IPC.importConflicts, () => listImportConflicts(ctx()));
  handle(IPC.parityReport, () => parityReport(ctx()));
  handle(IPC.readUsage, async (days: unknown) => {
    const d = typeof days === "number" && [7, 30, 90].includes(days) ? days : 30;
    return readUsage(ctx(), writeScope, d);
  });
  // Where items are in effect (#8, #9): read-only, names and origins only. The
  // project must be one Kitroom keeps lists for, or the open one.
  const reachHome = () => ({ home: homedir(), project: "", env: process.env });
  const reachList = async () => {
    const list = await knownProjects(reachHome());
    const open = currentProject();
    return open && !list.includes(open) ? [...list, open].sort((a, b) => a.localeCompare(b)) : list;
  };
  const reachTools = async () => {
    const [scanned, settings] = await Promise.all([scan({ ...reachHome(), env: await cliEnv() }), readSettings(reachHome())]);
    return scanned.tools.filter((t) => t.detected && !settings.disabledTools.includes(t.id)).map((t) => t.id);
  };
  handle(IPC.reachProjects, reachList);
  handle(IPC.reachProject, async (project: unknown) => {
    if (typeof project !== "string" || !(await reachList()).includes(project)) throw new Error("Unknown project.");
    const tools = await reachTools();
    let plugins: Awaited<ReturnType<typeof readPluginsHere>> | { error: string } | null = null;
    if (tools.includes("claude")) {
      const run = await claudeOutputRunner(project);
      plugins = run ? await readPluginsHere(run, project).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })) : { error: "Claude Code CLI not found." };
    }
    return projectReach(homedir(), process.env, project, tools, plugins);
  });
  handle(IPC.reachNames, async () => reachNames(homedir(), process.env, await reachList(), await reachTools()));
  handle(IPC.reachItem, async (kind: unknown, name: unknown) => {
    if (kind !== "skill" && kind !== "agent" && kind !== "mcp") throw new Error("Unknown kind.");
    if (typeof name !== "string" || !name || name.length > 200) throw new Error("Unknown name.");
    return itemPlaces(homedir(), process.env, await reachList(), await reachTools(), kind, name);
  });
  // Read-only: the official CLI lists plugins; project and local installs depend on
  // the folder it runs in, so it runs in the current project for the project scope.
  handle(IPC.listPlugins, async () => {
    const c = ctx();
    const run = await claudeOutputRunner(c.project || homedir());
    if (!run) throw new Error("Claude Code CLI not found.");
    return readPluginsHere(run, c.project);
  });
  handle(IPC.listAvailablePlugins, async () => {
    const c = ctx();
    const run = await claudeOutputRunner(c.project || homedir(), PLUGIN_TIMEOUT_MS);
    if (!run) throw new Error("Claude Code CLI not found.");
    return readAvailablePlugins(run);
  });
  // The action is checked, then checked again against a fresh list, so that only a
  // plugin installed here (or a new install) is changed. Kitroom never edits the
  // settings file; the CLI does, after a backup.
  handle(IPC.pluginAction, async (raw: unknown) => {
    const c = ctx();
    const action =
      raw && typeof raw === "object" && (raw as { target?: unknown }).target === "marketplace" ? checkMarketplaceAction(raw, !!c.project) : checkPluginAction(raw, !!c.project);
    const cwd = (action.scope ?? "user") === "user" ? c.project || homedir() : c.project;
    const list = await claudeOutputRunner(cwd);
    const run = await claudeOutputRunner(cwd, PLUGIN_TIMEOUT_MS);
    if (!list || !run) throw new Error("Claude Code CLI not found.");
    checkAgainstReport(action, await readPluginsHere(list, c.project), c.project);
    return runPluginAction(c, action, run);
  });
  // Backup paths stay in the main process.
  handle(IPC.pluginLog, async () => (await readPluginLog(ctx())).map(({ backups: _backups, ...e }) => ({ ...e, undoable: canUndo(e) })));
  handle(IPC.undoPluginAction, async (at: unknown) => {
    const c = ctx();
    const entry = (await readPluginLog(c)).find((e) => e.at === String(at));
    if (!entry) throw new Error("This plugin change can't be undone.");
    const scope = entry.action.scope ?? "user";
    if (scope !== "user" && !c.project) throw new Error("Open the same project first.");
    const run = await claudeOutputRunner(scope === "user" ? c.project || homedir() : c.project, PLUGIN_TIMEOUT_MS);
    if (!run) throw new Error("Claude Code CLI not found.");
    return undoPluginAction(c, entry.at, run);
  });
  // Profile ids are checked against a fixed pattern inside the adapter.
  handle(IPC.listProfiles, () => listProfiles(ctx()));
  handle(IPC.saveProfile, (name: unknown, id: unknown) => saveProfile(ctx(), String(name), id === undefined || id === null ? undefined : String(id)));
  handle(IPC.switchProfile, (id: unknown, previousName: unknown) => switchProfile(ctx(), String(id), String(previousName).slice(0, 60) || "Before switching"));
  handle(IPC.deleteProfile, (id: unknown) => deleteProfile(ctx(), String(id)));
  // The item is looked up again in a fresh report; anything not one-sided is refused.
  handle(IPC.matchParity, (kind: unknown, name: unknown) => {
    if (!["agent", "skill", "rule", "mcp"].includes(String(kind))) throw new Error("Invalid request.");
    return matchParity(ctx(), kind as ParityKind, String(name));
  });
  // The item is looked up again from the disk; anything not listed is refused.
  handle(IPC.resolveImportConflict, (kind: unknown, name: unknown, tool: unknown) => {
    if (!["agent", "skill", "rule", "mcp"].includes(String(kind)) || (tool !== "claude" && tool !== "codex")) throw new Error("Invalid request.");
    return resolveImportConflict(ctx(), kind as ConflictKind, String(name), tool);
  });
  handle(IPC.unmanageMcp, () => unmanageMcp(ctx()));

  handle(IPC.getPermissions, () => readManagedPermissions(ctx()));
  handle(IPC.savePermissions, (p: ManagedPermissions) => saveManagedPermissions(ctx(), p));
  handle(IPC.importPermissions, () => importPermissions(ctx()));
  handle(IPC.unmanagePermissions, () => unmanagePermissions(ctx()));

  handle(IPC.getHooks, () => readManagedHooks(ctx()));
  handle(IPC.saveHooks, (h: ManagedHooks) => saveManagedHooks(ctx(), h));
  handle(IPC.importHooks, () => importHooks(ctx()));
  handle(IPC.unmanageHooks, () => unmanageHooks(ctx()));

  handle(IPC.getClaudeGeneral, () => readManagedGeneral(ctx()));
  handle(IPC.saveClaudeGeneral, (s: ManagedClaudeSettings) => saveManagedGeneral(ctx(), s));
  handle(IPC.importClaudeGeneral, () => importGeneral(ctx()));
  handle(IPC.getCodexGeneral, () => readCodexGeneral(ctx()));
  handle(IPC.saveCodexGeneral, (s: ManagedCodexSettings) => saveCodexGeneral(ctx(), s));
  handle(IPC.importCodexGeneral, () => importCodexGeneral(ctx()));
  handle(IPC.unmanageCodexGeneral, () => unmanageCodexGeneral(ctx()));
  handle(IPC.getCodexRules, () => readCodexRules(ctx()));
  handle(IPC.saveCodexRules, (rules: CodexExecRule[]) => saveCodexRules(ctx(), rules));
  handle(IPC.startCodexRules, () => startCodexRules(ctx()));
  handle(IPC.unmanageCodexRules, () => unmanageCodexRules(ctx()));
  handle(IPC.codexRulesFromClaude, async () => {
    const perms = await readManagedPermissions(ctx());
    if (!perms) throw new Error("Kitroom does not manage Claude Code permissions yet.");
    return rulesFromClaude(perms);
  });
  handle(IPC.getCodexHooks, () => readCodexHooks(ctx()));
  handle(IPC.saveCodexHooks, (h: ManagedHooks) => saveCodexHooks(ctx(), h));
  handle(IPC.importCodexHooks, () => importCodexHooks(ctx()));
  handle(IPC.unmanageCodexHooks, () => unmanageCodexHooks(ctx()));
  handle(IPC.claudeHooksForCodex, () => claudeHooksForCodex(ctx()));
  handle(IPC.unmanageClaudeGeneral, () => unmanageGeneral(ctx()));

  handle(IPC.getOutputStyles, () => listOutputStyles(ctx()));
  handle(IPC.saveOutputStyle, (s: ManagedOutputStyle, previousId?: string) => saveOutputStyle(ctx(), s, previousId));
  handle(IPC.deleteOutputStyle, (id: string) => deleteOutputStyle(ctx(), id));
  handle(IPC.importOutputStyles, () => importOutputStyles(ctx()));
  handle(IPC.unmanageOutputStyles, () => unmanageOutputStyles(ctx()));

  handle(IPC.getLocalOff, () => localState(ctx()));
  handle(IPC.saveLocalOff, async (off: unknown) => {
    const c = ctx();
    const o = (off ?? {}) as { skills?: unknown; mcpjson?: unknown };
    if (!Array.isArray(o.skills) || !Array.isArray(o.mcpjson)) throw new Error("Invalid lists.");
    await saveLocal(c, { skills: o.skills as string[], mcpjson: o.mcpjson as string[] });
    return localState(c);
  });
  handle(IPC.unmanageLocalOff, () => unmanageLocal(ctx()));
  handle(IPC.getKeybindings, () => readManagedKeybindings(ctx()));
  handle(IPC.saveKeybindings, (k: ManagedKeybindings) => saveManagedKeybindings(ctx(), k));
  handle(IPC.importKeybindings, () => importKeybindings(ctx()));
  handle(IPC.unmanageKeybindings, () => unmanageKeybindings(ctx()));

  handle(IPC.getDrift, () => detectDrift(ctx()));
  // Only a path the drift check reports for this scope can be taken in.
  handle(IPC.adoptDrift, async (path: unknown) => {
    const c = ctx();
    if (typeof path !== "string" || !(await detectDrift(c)).some((d) => d.path === path && d.target)) throw new Error("This file has no outside changes Kitroom can take in.");
    await adoptDrift(c, path);
  });

  handle(IPC.previewApply, async () => {
    const c = ctx();
    const set = await preview(c, await runners());
    const now = Date.now();
    for (const [id, p] of previews) if (now - p.at > PREVIEW_TTL_MS) previews.delete(id);
    previews.set(set.id, { set, ctx: c, at: now });
    return displayChangeSet(set);
  });

  handle(IPC.apply, async (id: string): Promise<ApplyResult> => {
    const entry = previews.get(id);
    if (!entry) return { ok: false, expired: true, error: "This preview expired. Preview again." };
    previews.delete(id);
    try {
      // Applies to the scope the preview was made for, even if the UI switched since.
      return { ok: true, manifest: summary(await apply(entry.ctx, entry.set, await runners())) };
    } catch (e) {
      if (e instanceof ConflictError) return { ok: false, error: e.message, conflicts: e.paths };
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  handle(IPC.undo, async (id: string) => undo(ctx(), id, await runners()));

  handle(IPC.history, async () => (await history(ctx())).map(summary));
  handle(IPC.applyDetail, (id: unknown) => applyDetail(ctx(), String(id)));
  handle(IPC.restoreTo, async (id: unknown) => restoreTo(ctx(), String(id), await runners()));
}

/** Manifests hold MCP definitions (with secrets): only send what the UI needs. */
function summary(m: import("@kitroom/adapters").ApplyManifest) {
  return {
    id: m.id,
    createdAt: m.createdAt,
    undoneAt: m.undoneAt,
    fileCount: m.entries.length,
    commandCount: m.commands?.length ?? 0,
  };
}

/**
 * Smoke check for packaged builds: runs a real preview (rulesync worker in a
 * utility process) against a temporary home. Touches nothing outside a temp dir.
 */
export async function smokeCheckWorker(): Promise<void> {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const root = await mkdtemp(join(tmpdir(), "kitroom-smoke-"));
  try {
    const home = join(root, "home");
    const smokeCtx: PathContext = { home, project: "", env: { KITROOM_HOME: join(root, "forge") } };
    await saveAgent(smokeCtx, { name: "smoke", description: "Smoke test", body: "Hi", targets: ["claude", "codex"] });
    const set = await preview(smokeCtx, { worker: utilityRunner, claude: null });
    const creates = set.changes.filter((c) => c.action === "create").length;
    if (creates !== 2) throw new Error(`expected 2 planned files, got ${creates}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

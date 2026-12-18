// Files Kitroom wrote that were changed outside Kitroom since (edited by hand,
// or rewritten by the tool itself). The next apply would replace those edits, so
// the app lists them, shows the difference, and can take an edit into Kitroom
// instead ("keep this version"). When the Claude Code and Codex copies of an item
// both changed, the user picks which one to keep.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, dirname, relative, sep } from "node:path";
import type { ToolId } from "@kitroom/model";
import { claudePaths } from "../claude/paths";
import { codexPaths } from "../codex/paths";
import type { PathContext } from "../types";
import { claudeSettingsPath } from "./permissions";
import { importGeneral, readStoredGeneral, unmanageGeneral } from "./claude-general";
import { importHooks, readStoredHooks, unmanageHooks } from "./claude-hooks";
import { importCodexHooks, readStoredCodexHooks, unmanageCodexHooks } from "./codex-hooks";
import { importKeybindings, keybindingsFile, readStoredKeybindings, unmanageKeybindings } from "./claude-keybindings";
import { outputStylesDir, outputStylesSource, readStoredOutputStyles } from "./claude-output-styles";
import { readManagedRule, saveManagedRule } from "./config-store";
import { importAgents, importSkills } from "./import";
import { claudeLocalFile, readLocalFile, readStoredLocal, saveLocal } from "./claude-local";
import { editedOutside, managedPartsHash } from "./managed-parts";
import { importPermissions, readManagedPermissions, unmanagePermissions } from "./permissions";
import { deleteAgent, deleteSkill, listAgents, listSkills, readState, writeAgent, writeFileAtomic, writeSkill, writeState } from "./store";

/** What a changed file belongs to, when Kitroom can take the edit in. */
export type DriftTarget =
  | { kind: "agent"; name: string; tool: ToolId }
  | { kind: "skill"; name: string; tool: ToolId }
  | { kind: "rule"; tool: ToolId }
  | { kind: "outputStyle"; id: string }
  | { kind: "claudeSettings" }
  | { kind: "claudeLocal" }
  | { kind: "keybindings" }
  | { kind: "codexHooks" };

export interface DriftEntry {
  path: string;
  status: "modified" | "deleted";
  /** null: Kitroom cannot take this edit in (e.g. MCP files); applying replaces it. */
  target: DriftTarget | null;
}

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** First folder below `root` that `path` is in (`<root>/<name>/...`), or the file name without extension. */
function itemName(root: string, path: string, ext?: string): string | null {
  const rel = relative(root, path);
  if (!rel || rel.startsWith("..")) return null;
  const parts = rel.split(sep);
  if (ext) return parts.length === 1 && rel.endsWith(ext) ? basename(rel, ext) : null;
  return parts.length > 1 ? parts[0]! : null;
}

export function driftTarget(ctx: PathContext, path: string): DriftTarget | null {
  const scope = ctx.project ? "project" : "global";
  const claude = claudePaths(ctx)[scope];
  const codex = codexPaths(ctx)[scope];
  if (path === claudeSettingsPath(ctx)) return { kind: "claudeSettings" };
  if (ctx.project && path === claudeLocalFile(ctx)) return { kind: "claudeLocal" };
  if (!ctx.project && path === keybindingsFile(ctx)) return { kind: "keybindings" };
  if (path === claude.rulesFile) return { kind: "rule", tool: "claude" };
  if (path === codex.rulesFile) return { kind: "rule", tool: "codex" };
  if (path === codex.hooks) return { kind: "codexHooks" };
  const id = itemName(outputStylesDir(ctx), path, ".md");
  if (id) return { kind: "outputStyle", id };
  for (const [tool, dir, ext] of [["claude", claude.agentsDir, ".md"], ["codex", codex.agentsDir, ".toml"]] as const) {
    const name = itemName(dir, path, ext);
    if (name) return { kind: "agent", name, tool };
  }
  for (const [tool, dir] of [["claude", claude.skillsDir], ["codex", codex.skillsDir]] as const) {
    const name = itemName(dir, path);
    if (name) return { kind: "skill", name, tool };
  }
  return null;
}

/** Files Kitroom wrote in this scope that were changed or deleted outside Kitroom since. */
export async function detectDrift(ctx: PathContext): Promise<DriftEntry[]> {
  const state = await readState(ctx);
  const out: DriftEntry[] = [];
  for (const path of Object.keys(state.managed).sort()) {
    const text = await readOrNull(path);
    if (!editedOutside(ctx, state, path, text)) continue;
    out.push({ path, status: text === null ? "deleted" : "modified", target: text === null ? null : driftTarget(ctx, path) });
  }
  return out;
}

/**
 * Makes the file's current content Kitroom's version of the item it belongs to.
 * The other tool's settings of that item and its targets are kept; the next apply
 * then writes the kept version to the other tool too.
 */
export async function adoptDrift(ctx: PathContext, path: string): Promise<void> {
  const target = driftTarget(ctx, path);
  const text = await readOrNull(path);
  if (!target || text === null) throw new Error(`Kitroom cannot take ${path} in. Apply to replace it, or edit it in Kitroom.`);

  switch (target.kind) {
    case "rule": {
      const rule = await readManagedRule(ctx);
      if (!rule) throw new Error("Kitroom does not manage the rules file.");
      await saveManagedRule(ctx, { ...rule, body: text });
      break;
    }
    case "outputStyle": {
      if (!(await readStoredOutputStyles(ctx))?.has(target.id)) throw new Error(`Kitroom does not manage the output style ${target.id}.`);
      await writeFileAtomic(`${outputStylesSource(ctx)}${sep}${target.id}.md`, text);
      break;
    }
    case "claudeSettings": {
      // Take each managed part again from the file, as when starting to manage it.
      if (await readManagedPermissions(ctx)) {
        await unmanagePermissions(ctx);
        await importPermissions(ctx);
      }
      if (await readStoredHooks(ctx)) {
        await unmanageHooks(ctx);
        await importHooks(ctx);
      }
      if (await readStoredGeneral(ctx)) {
        await unmanageGeneral(ctx);
        await importGeneral(ctx);
      }
      break;
    }
    case "claudeLocal": {
      if (!(await readStoredLocal(ctx))) throw new Error("Kitroom does not manage what is off in this project.");
      await saveLocal(ctx, await readLocalFile(ctx));
      break;
    }
    case "codexHooks": {
      if (!(await readStoredCodexHooks(ctx))) throw new Error("Kitroom does not manage Codex hooks.");
      await unmanageCodexHooks(ctx);
      await importCodexHooks(ctx);
      break;
    }
    case "keybindings": {
      if (!(await readStoredKeybindings(ctx))) throw new Error("Kitroom does not manage keybindings.");
      await unmanageKeybindings(ctx);
      await importKeybindings(ctx);
      break;
    }
    case "agent": {
      const old = (await listAgents(ctx)).find((a) => a.name === target.name);
      if (!old) throw new Error(`Kitroom does not manage the agent ${target.name}.`);
      await deleteAgent(ctx, old.name);
      const r = await importAgents(ctx, { name: old.name, tool: target.tool });
      const taken = (await listAgents(ctx)).find((a) => a.name === old.name);
      if (!taken || !r.added.includes(old.name)) {
        await writeAgent(ctx, old);
        throw new Error(`Could not read ${path}${r.skipped[0] ? ` (${r.skipped[0].reason})` : ""}. Kitroom's version is unchanged.`);
      }
      await writeAgent(
        ctx,
        target.tool === "claude"
          ? { ...taken, targets: old.targets, codexExtra: old.codexExtra }
          : { ...taken, targets: old.targets, model: old.model, tools: old.tools, claudeExtra: old.claudeExtra },
        old.name,
      );
      break;
    }
    case "skill": {
      const old = (await listSkills(ctx)).find((s) => s.name === target.name);
      if (!old) throw new Error(`Kitroom does not manage the skill ${target.name}.`);
      await deleteSkill(ctx, old.name);
      const r = await importSkills(ctx, { name: old.name, tool: target.tool });
      const taken = (await listSkills(ctx)).find((s) => s.name === old.name);
      if (!taken || !r.added.includes(old.name)) {
        await writeSkill(ctx, old);
        throw new Error(`Could not take ${dirname(path)} in${r.skipped[0] ? ` (${r.skipped[0].reason})` : ""}. Kitroom's version is unchanged.`);
      }
      // Claude-only fields are not in the Codex copy: keep them from Kitroom's version.
      const claudeOnly = old.extra?.claudecode;
      await writeSkill(
        ctx,
        target.tool === "claude"
          ? { ...taken, targets: old.targets }
          : {
              ...taken,
              targets: old.targets,
              ...(old.argumentHint ? { argumentHint: old.argumentHint } : {}),
              extra: { ...(taken.extra ?? {}), ...(claudeOnly ? { claudecode: claudeOnly } : {}) },
            },
        old.name,
      );
      break;
    }
  }
  // The file is now Kitroom's version: record it as written by Kitroom (for a skill,
  // every file of its folder), so it is no longer reported.
  const state = await readState(ctx);
  const owned = target.kind === "skill" ? Object.keys(state.managed).filter((p) => p === path || p.startsWith(dirname(path) + sep)) : [path];
  for (const p of owned) {
    const now = await readOrNull(p);
    if (now === null) continue;
    state.managed[p] = createHash("sha256").update(now).digest("hex");
    const parts = managedPartsHash(ctx, p, now);
    if (parts === null) delete state.parts[p];
    else state.parts[p] = parts;
  }
  await writeState(ctx, state);
}

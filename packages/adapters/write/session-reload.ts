// Which kinds of Claude Code configuration an apply changes, so the preview can
// say how an open Claude Code session picks each one up (#13). Only paths;
// file contents are read just to see whether `model` / `effortLevel` changed.
import { sep } from "node:path";
import { CLAUDE_RELOAD, RELOAD_ORDER, type ReloadKind } from "@kitroom/model";
import { claudePaths } from "../claude/paths";
import type { PathContext } from "../types";
import type { CommandChange } from "./claude-mcp";
import type { Change } from "./pipeline";

/** Keys Claude Code reads only at session start (settings docs, "When edits take effect"). */
const START_ONLY_KEYS = ["model", "effortLevel"] as const;

const inside = (path: string, dir: string) => path === dir || path.startsWith(dir + sep);

function topKeys(text: string | null): Record<string, unknown> {
  try {
    const v = text ? JSON.parse(text) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function startOnlyChanged(c: Change): boolean {
  const before = topKeys(c.before);
  const after = topKeys(c.after);
  return START_ONLY_KEYS.some((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}

/** Kinds of Claude Code configuration that `changes` / `commands` change, in display order. */
export function sessionReloadKinds(ctx: PathContext, changes: Change[], commands: CommandChange[]): ReloadKind[] {
  const { global: g, project: p } = claudePaths(ctx);
  const found = new Set<ReloadKind>();
  for (const c of changes) {
    if (c.action === "unchanged") continue;
    const path = c.path;
    if (inside(path, g.agentsDir) || inside(path, p.agentsDir)) found.add("agents");
    else if (inside(path, g.skillsDir) || inside(path, p.skillsDir)) found.add("skills");
    else if (inside(path, g.outputStylesDir) || inside(path, p.outputStylesDir)) found.add("outputStyles");
    else if (path === g.rulesFile || path === p.rulesFile) found.add("rules");
    else if (path === g.keybindings) found.add("keybindings");
    else if (path === p.mcpJson) found.add("projectMcp");
    else if (path === g.settings || path === p.settings || path === p.localSettings) {
      found.add("settings");
      if (startOnlyChanged(c)) found.add("startOnlySettings");
    }
  }
  if (commands.some((c) => c.tool === "claude" && c.action !== "unchanged")) found.add("userMcp");
  return RELOAD_ORDER.filter((k) => found.has(k) && CLAUDE_RELOAD[k]);
}

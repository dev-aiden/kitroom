// Which kind of setting each applied file is, for the reload advice (#13).
import { isAbsolute, relative } from "node:path";
import type { ReloadKind, ToolId } from "@kitroom/model";
import { claudePaths } from "../claude/paths";
import { codexPaths } from "../codex/paths";
import type { PathContext } from "../types";

const under = (path: string, dir: string) => {
  const rel = relative(dir, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
};

/** The tool and kind of an applied file, or null when it is not one Kitroom knows. */
export function reloadKindOf(ctx: PathContext, path: string): { tool: ToolId; kind: ReloadKind } | null {
  const scope = ctx.project ? "project" : "global";
  const c = claudePaths(ctx)[scope] as Record<string, string | undefined>;
  const x = codexPaths(ctx)[scope] as Record<string, string | undefined>;
  const checks: [ToolId, ReloadKind, string | undefined, boolean][] = [
    ["claude", "settings", c.settings, false],
    ["claude", "keybindings", c.keybindings, false],
    ["claude", "rules", c.rulesFile, false],
    ["claude", "rules", c.rulesDir, true],
    ["claude", "agents", c.agentsDir, true],
    ["claude", "skills", c.skillsDir, true],
    ["claude", "outputStyles", c.outputStylesDir, true],
    ["claude", "mcp", c.mcpJson, false],
    ["codex", "codexConfig", x.config, false],
    ["codex", "rules", x.rulesFile, false],
    ["codex", "agents", x.agentsDir, true],
    ["codex", "skills", x.skillsDir, true],
    ["codex", "hooks", x.hooks, false],
    ["codex", "codexRules", x.execRulesDir, true],
  ];
  for (const [tool, kind, target, dir] of checks) {
    if (target && (dir ? under(path, target) : path === target)) return { tool, kind };
  }
  return null;
}

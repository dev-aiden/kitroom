// Turning a global skill or MCP server off in one project (#10).
//
// Each tool's own off switch, written in the project's shared files:
//   Claude Code  skill   permissions.deny  Skill(<name>), Skill(<name> *)   (permissions.md)
//                MCP     permissions.deny  mcp__<server>                   (mcp.md: blocks its tools)
//   Codex        MCP     .codex/config.toml [mcp_servers.<name>] enabled = false (codex-general.ts)
//                skill   not possible: Codex reads `skills.config` from the user config only
//
// Claude Code's own per-project switches (`/mcp` → ~/.claude.json, `/skills` →
// settings.local.json) live in files Kitroom does not write, so they are only read.
// This module changes Kitroom's copy only; the next preview and apply write the files.
import type { ManagedPermissions, ProjectOff, ProjectOffChange } from "@kitroom/model";
import type { PathContext } from "../types";
import { readFile } from "node:fs/promises";
import { parse as parseToml } from "smol-toml";
import { codexConfigPath, importCodexGeneral, offServersIn, readCodexGeneral, saveCodexGeneral, SERVER_NAME } from "./codex-general";
import { claudeSettingsPath, importPermissions, readManagedPermissions, saveManagedPermissions } from "./permissions";
import { ensureForgeDirs } from "./store";

/** The deny rules that turn an item off in Claude Code. */
export function claudeOffRules(kind: "skill" | "mcp", name: string): string[] {
  return kind === "mcp" ? [`mcp__${name}`] : [`Skill(${name})`, `Skill(${name} *)`];
}

/** Items a deny list turns off completely (a skill needs both of its rules). */
export function offInDeny(deny: readonly string[]): { skills: string[]; mcp: string[] } {
  const set = new Set(deny.map((d) => d.trim()));
  const skills: string[] = [];
  const mcp: string[] = [];
  for (const d of set) {
    const s = /^Skill\(([^\s()*]+)\)$/.exec(d);
    if (s && set.has(`Skill(${s[1]} *)`)) skills.push(s[1]!);
    const m = /^mcp__([A-Za-z0-9_.-]+)$/.exec(d);
    if (m && !m[1]!.includes("__")) mcp.push(m[1]!);
  }
  return { skills: skills.sort(), mcp: mcp.sort() };
}

/**
 * What this project turns off in the files Kitroom writes: Kitroom's copy when it
 * manages that part, otherwise the project's own file (what importing would take).
 */
export async function readProjectOff(ctx: PathContext): Promise<ProjectOff> {
  if (!ctx.project) throw new Error("Choose a project first.");
  const perms = await readManagedPermissions(ctx);
  const codex = await readCodexGeneral(ctx);
  let deny = perms?.deny;
  if (!deny) {
    const s = await readJson(claudeSettingsPath(ctx));
    const p = isObject(s.permissions) ? s.permissions : {};
    deny = Array.isArray(p.deny) ? p.deny.filter((d): d is string => typeof d === "string") : [];
  }
  let mcpOff = codex?.mcpOff;
  if (!codex) {
    try {
      mcpOff = offServersIn(parseToml(await readFile(codexConfigPath(ctx), "utf8")) as Record<string, unknown>);
    } catch {
      mcpOff = [];
    }
  }
  return { claude: offInDeny(deny), codex: { mcp: mcpOff ?? [] } };
}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

async function readJson(path: string): Promise<Record<string, unknown>> {
  try {
    const v = JSON.parse(await readFile(path, "utf8")) as unknown;
    return isObject(v) ? v : {};
  } catch {
    return {};
  }
}

const NAME = SERVER_NAME;

export async function setProjectOff(ctx: PathContext, change: ProjectOffChange): Promise<ProjectOff> {
  if (!ctx.project) throw new Error("Choose a project first.");
  const { tool, kind, name, off } = change;
  if (kind !== "skill" && kind !== "mcp") throw new Error("Only skills and MCP servers can be turned off per project.");
  if (typeof name !== "string" || !NAME.test(name)) throw new Error(`"${String(name)}" cannot be turned off here.`);
  await ensureForgeDirs(ctx);
  if (tool === "claude") {
    await importPermissions(ctx);
    const perms = (await readManagedPermissions(ctx)) as ManagedPermissions;
    const rules = claudeOffRules(kind, name);
    const blocking = (["allow", "ask"] as const).flatMap((a) => perms[a].filter((r) => rules.includes(r)));
    if (off && blocking.length) throw new Error(`This project's permissions list ${blocking.join(", ")} under allow or ask. Remove it there first.`);
    const deny = perms.deny.filter((r) => !rules.includes(r));
    if (off) deny.push(...rules);
    await saveManagedPermissions(ctx, { ...perms, deny });
  } else if (tool === "codex") {
    if (kind === "skill") throw new Error("Codex has no per-project switch for skills.");
    await importCodexGeneral(ctx);
    const current = (await readCodexGeneral(ctx)) ?? {};
    const list = (current.mcpOff ?? []).filter((n) => n !== name);
    if (off) list.push(name);
    await saveCodexGeneral(ctx, { ...current, mcpOff: list });
  } else {
    throw new Error("Only Claude Code and Codex can turn items off per project.");
  }
  return readProjectOff(ctx);
}

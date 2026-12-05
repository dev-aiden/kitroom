// Finds Claude Code permission rules that never take effect.
//
// Claude Code checks deny, then ask, then allow, and the first matching rule
// wins. A rule is reported only when another rule certainly matches everything
// it matches; path globs and other patterns Kitroom cannot compare are left
// alone, so there are no false alarms.

import type { ManagedPermissions, PermissionAction } from "./index";

export interface PermissionConflict {
  action: PermissionAction;
  rule: string;
  /**
   * shadowed: a rule in a list checked earlier (deny before ask before allow) covers it.
   * redundant: a broader rule in the same list already covers it.
   */
  kind: "shadowed" | "redundant";
  by: { action: PermissionAction; rule: string };
}

interface Parsed {
  tool: string;
  spec: string | null;
}

function parse(rule: string): Parsed {
  const m = /^([^()]+?)\((.*)\)$/s.exec(rule.trim());
  return m ? { tool: m[1].trim(), spec: m[2] } : { tool: rule.trim(), spec: null };
}

/** Bash(cmd:*) / Bash(cmd *) → "cmd" with how the wildcard was written; null for other specs. */
function bashPrefix(spec: string): { prefix: string; colon: boolean } | null {
  const m = /^(.*?)(:\*| \*)$/s.exec(spec);
  if (!m || !m[1] || m[1].includes("*")) return null;
  return { prefix: m[1], colon: m[2] === ":*" };
}

/** True when every use `narrow` matches is also matched by `broad`. */
export function permissionCovers(broad: string, narrow: string): boolean {
  if (broad.trim() === narrow.trim()) return true;
  const b = parse(broad);
  const n = parse(narrow);

  // mcp__server and mcp__server__* cover every tool of that server.
  if (b.spec === null && n.tool.startsWith("mcp__")) {
    const server = /^mcp__(.+?)(?:__\*)?$/.exec(b.tool)?.[1];
    if (server && !server.includes("__") && n.tool.startsWith(`mcp__${server}__`)) return true;
  }

  if (b.tool !== n.tool) return false;
  if (b.spec === null || b.spec === "*") return true;
  if (n.spec === null) return false;
  if (b.spec === n.spec) return true;

  if (b.tool === "Bash") {
    const wide = bashPrefix(b.spec);
    if (!wide) return false;
    const own = bashPrefix(n.spec);
    const base = own ? own.prefix : n.spec;
    if (base.includes("*")) return false;
    if (base.startsWith(`${wide.prefix} `)) return true;
    // "git:*" also matches plain "git"; "git *" needs an argument.
    return wide.colon && base === wide.prefix && (!own || own.colon);
  }
  return false;
}

/** Rules that never apply, at most one finding per rule (shadowed first). */
export function permissionConflicts(p: ManagedPermissions): PermissionConflict[] {
  const order: PermissionAction[] = ["deny", "ask", "allow"];
  const out: PermissionConflict[] = [];
  for (const action of ["allow", "ask", "deny"] as const) {
    const rank = order.indexOf(action);
    for (const rule of p[action]) {
      let found: PermissionConflict | null = null;
      for (const earlier of order.slice(0, rank)) {
        const by = p[earlier].find((r) => permissionCovers(r, rule));
        if (by !== undefined) {
          found = { action, rule, kind: "shadowed", by: { action: earlier, rule: by } };
          break;
        }
      }
      if (!found) {
        const list = p[action];
        const at = list.indexOf(rule);
        // Two rules that cover each other (Bash and Bash(*)): report only the later one.
        const by = list.find((r, i) => i !== at && r !== rule && permissionCovers(r, rule) && (i < at || !permissionCovers(rule, r)));
        if (by !== undefined) found = { action, rule, kind: "redundant", by: { action, rule: by } };
      }
      if (found) out.push(found);
    }
  }
  return out;
}

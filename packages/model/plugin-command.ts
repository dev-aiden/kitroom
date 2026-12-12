// The `claude plugin …` arguments for a plugin change (#6, #7). Shared by the
// main process (which runs them) and the renderer (which shows them).
import type { PluginOp } from "./index";

/** CLI arguments for an op (always with --json, never with -y). */
export function opArgs(op: PluginOp): string[] {
  switch (op.kind) {
    case "install":
    case "enable":
    case "disable":
    case "update":
      return ["plugin", op.kind, op.plugin, "--scope", op.scope, "--json"];
    case "uninstall":
      return ["plugin", "uninstall", op.plugin, "--scope", op.scope, "--keep-data", "--json"];
    case "marketplaceAdd":
      return ["plugin", "marketplace", "add", op.source, "--scope", op.scope, "--json"];
    case "marketplaceRemove":
      return ["plugin", "marketplace", "remove", op.name, "--json"];
    case "marketplaceUpdate":
      return ["plugin", "marketplace", "update", op.name, "--json"];
  }
}

const quote = (a: string) => (/^[A-Za-z0-9._~/:@+#=-]+$/.test(a) ? a : JSON.stringify(a));
export const commandText = (op: PluginOp) => ["claude", ...opArgs(op)].map(quote).join(" ");

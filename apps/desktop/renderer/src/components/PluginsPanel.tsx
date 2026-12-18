// Claude Code plugins and marketplaces (#5, #6). Read on request with the official
// CLI; each plugin shows what it contains, by name only. Changes run the official
// `claude plugin` command after a confirm, a backup of the settings file it writes,
// and are listed with an undo that runs the opposite command.
import { useEffect, useState } from "react";
import type { AnyPluginAction, AvailablePlugin, MarketplaceAction, MarketplaceInfo, PluginAction, PluginComponents, PluginInfo, PluginLogEntry, PluginReport, PluginScope } from "../../../shared/api";

type LogEntry = Omit<PluginLogEntry, "backups"> & { undoable: boolean };

function isMarket(a: AnyPluginAction): a is MarketplaceAction {
  return (a as MarketplaceAction).target === "marketplace";
}
import { errorText } from "../format";
import { useT } from "../i18n";
import { Badge } from "./Badges";

const KINDS: readonly (keyof Omit<PluginComponents, "unreadable" | "truncated">)[] = [
  "skills",
  "agents",
  "commands",
  "hooks",
  "mcpServers",
  "lspServers",
  "outputStyles",
];

const SCOPES = ["user", "project", "local", "managed", "session", "synced"] as const;

function scopeLabel(t: ReturnType<typeof useT>, scope: string): string {
  return (SCOPES as readonly string[]).includes(scope) ? t(`plugins.scope.${scope as (typeof SCOPES)[number]}`) : scope;
}

const SETTINGS_FILE: Record<PluginScope, string> = {
  user: "~/.claude/settings.json",
  project: ".claude/settings.json",
  local: ".claude/settings.local.json",
};

export function commandLine(a: AnyPluginAction): string {
  if (isMarket(a)) return a.kind === "add" ? `claude plugin marketplace add ${a.source} --scope ${a.scope}` : `claude plugin marketplace ${a.kind} ${a.name}`;
  return `claude plugin ${a.kind} ${a.id}${a.kind === "uninstall" ? " --keep-data" : ""} --scope ${a.scope}`;
}

/** The command that undoes a logged change. */
function undoLine(e: LogEntry): string {
  const a = e.action;
  if (isMarket(a)) return `claude plugin marketplace remove ${e.added} --scope ${a.scope}`;
  return commandLine({ ...a, kind: REVERSE[a.kind] });
}

export function PluginsPanel({ active }: { active: boolean }) {
  const t = useT();
  const [report, setReport] = useState<PluginReport | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  async function load() {
    setBusy(true);
    setError(null);
    try {
      setReport(await window.kitroom.listPlugins());
      setLog(await window.kitroom.pluginLog());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function confirmText(a: AnyPluginAction): string {
    if (isMarket(a)) {
      if (a.kind === "update") return t("plugins.market.updateConfirm", { command: commandLine(a) });
      if (a.kind === "remove") {
        const from = report?.plugins.filter((p) => p.marketplace === a.name).map((p) => p.id) ?? [];
        return [
          t("plugins.market.removeConfirm", { command: commandLine(a) }),
          from.length ? t("plugins.market.removePlugins", { list: [...new Set(from)].join(", ") }) : t("plugins.market.removeNoPlugins"),
        ].join("\n\n");
      }
      return [t("plugins.market.addConfirm", { command: commandLine(a), file: SETTINGS_FILE[a.scope!] }), t("plugins.market.trust")]
        .concat(a.scope === "project" ? [t("plugins.projectNote")] : [])
        .join("\n\n");
    }
    const lines = [t("plugins.confirm", { command: commandLine(a), file: SETTINGS_FILE[a.scope] })];
    if (a.kind === "install" || a.kind === "enable") lines.push(t("plugins.trust"));
    if (a.kind === "uninstall") lines.push(t("plugins.uninstallNote"));
    if (a.scope === "project") lines.push(t("plugins.projectNote"));
    return lines.join("\n\n");
  }

  async function act(a: AnyPluginAction) {
    if (!confirm(confirmText(a))) return;
    await finish(() => window.kitroom.pluginAction(a));
  }

  async function undo(e: LogEntry) {
    if (!confirm(t("plugins.undoConfirm", { command: undoLine(e) }))) return;
    await finish(() => window.kitroom.undoPluginAction(e.at));
  }

  async function finish(run: () => Promise<{ ok: boolean; message: string; already?: boolean }>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const r = await run();
      if (r.ok) setMessage(r.already ? t("plugins.already") : t("plugins.done", { message: r.message }));
      else setError(t("plugins.failed", { message: r.message }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
    await load();
  }

  // Read once when the section is first opened; Refresh reads again.
  useEffect(() => {
    if (active && !report && !busy && !error) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 text-sm">
      <div className="flex items-center gap-2">
        <p className="text-xs text-neutral-400">{t("plugins.intro2")}</p>
        <button className="btn ml-auto" disabled={busy} onClick={load}>
          {t(busy ? "plugins.loading" : "plugins.refresh")}
        </button>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      {message && <p className="text-xs text-emerald-300">{message}</p>}
      {report && (
        <>
          <section className="space-y-2">
            <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("plugins.installed", { n: report.plugins.length })}</h3>
            {report.plugins.length === 0 ? (
              <p className="text-xs text-neutral-500">{t("plugins.none")}</p>
            ) : (
              <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
                {report.plugins.map((p) => {
                  const key = `${p.id}|${p.scope}|${p.projectPath ?? ""}`;
                  return <PluginRow key={key} plugin={p} open={open === key} busy={busy} onAct={act} onToggle={() => setOpen(open === key ? null : key)} />;
                })}
              </ul>
            )}
          </section>
          <section className="space-y-2">
            <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("plugins.marketplaces", { n: report.marketplaces.length })}</h3>
            {report.marketplaceError ? (
              <p className="text-xs text-red-400">{t("plugins.marketplaceError", { error: report.marketplaceError })}</p>
            ) : report.marketplaces.length === 0 ? (
              <p className="text-xs text-neutral-500">{t("plugins.noMarketplaces")}</p>
            ) : (
              <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
                {report.marketplaces.map((m) => (
                  <MarketplaceRow key={m.name} market={m} busy={busy} onAct={act} />
                ))}
              </ul>
            )}
          </section>
          <AddMarketplaceForm hasProject={!!report.hasProject} busy={busy} onAdd={act} />
          <InstallForm report={report} busy={busy} onInstall={act} />
          {log.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("plugins.history")}</h3>
              <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
                {[...log]
                  .reverse()
                  .slice(0, 20)
                  .map((e) => (
                    <li key={e.at} className="flex items-center gap-2 px-3 py-2 text-xs">
                      <span className="shrink-0 text-neutral-500">{new Date(e.at).toLocaleString()}</span>
                      <code className="min-w-0 truncate text-neutral-300">{commandLine(e.action)}</code>
                      {!e.ok && <Badge className="border-neutral-700 text-neutral-500">{t("plugins.notChanged")}</Badge>}
                      {e.undoneAt && <Badge className="border-neutral-700 text-neutral-500">{t("plugins.undone")}</Badge>}
                      {e.undoable && (
                        <button className="btn ml-auto shrink-0" disabled={busy} onClick={() => undo(e)}>
                          {t("plugins.undo")}
                        </button>
                      )}
                    </li>
                  ))}
              </ul>
            </section>
          )}
          <p className="text-xs text-neutral-500">{t("plugins.howToChange")}</p>
        </>
      )}
    </div>
  );
}

const REVERSE: Record<PluginAction["kind"], PluginAction["kind"]> = { install: "uninstall", uninstall: "install", enable: "disable", disable: "enable" };

function MarketplaceRow({ market: m, busy, onAct }: { market: MarketplaceInfo; busy: boolean; onAct(a: AnyPluginAction): void }) {
  const t = useT();
  return (
    <li className="flex items-center gap-2 px-3 py-2 text-xs">
      <span className="font-medium text-neutral-200">{m.name}</span>
      <Badge className="border-neutral-700 text-neutral-400">{m.source}</Badge>
      {m.location && <span className="min-w-0 truncate text-neutral-500">{m.location}</span>}
      {m.ref && <span className="shrink-0 text-neutral-500">@{m.ref}</span>}
      {m.source !== "claudeai" && (
        <span className="ml-auto flex shrink-0 gap-2">
          <button className="btn" disabled={busy} onClick={() => onAct({ target: "marketplace", kind: "update", name: m.name })}>
            {t("plugins.market.update")}
          </button>
          <button className="btn" disabled={busy} onClick={() => onAct({ target: "marketplace", kind: "remove", name: m.name })}>
            {t("plugins.uninstall")}
          </button>
        </span>
      )}
    </li>
  );
}

function AddMarketplaceForm({ hasProject, busy, onAdd }: { hasProject: boolean; busy: boolean; onAdd(a: AnyPluginAction): void }) {
  const t = useT();
  const [source, setSource] = useState("");
  const [scope, setScope] = useState<PluginScope>("user");
  const value = source.trim();
  const valid = /^[A-Za-z0-9._~/\\:@#+=?-]{1,500}$/.test(value) && !value.startsWith("-");
  const scopes: PluginScope[] = hasProject ? ["user", "project", "local"] : ["user"];
  return (
    <section className="space-y-2">
      <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("plugins.market.add")}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input min-w-0 flex-1 font-mono text-xs" placeholder="owner/repo" value={source} onChange={(e) => setSource(e.target.value)} />
        <select className="input text-xs" value={scope} onChange={(e) => setScope(e.target.value as PluginScope)}>
          {scopes.map((s) => (
            <option key={s} value={s}>
              {scopeLabel(t, s)}
            </option>
          ))}
        </select>
        <button className="btn" disabled={busy || !valid} onClick={() => onAdd({ target: "marketplace", kind: "add", source: value, scope })}>
          {t("plugins.market.addButton")}
        </button>
      </div>
      {value && !valid && <p className="text-xs text-amber-300">{t("plugins.market.badSource")}</p>}
      <p className="text-xs text-neutral-500">{t("plugins.market.addNote")}</p>
    </section>
  );
}

function InstallForm({ report, busy, onInstall }: { report: PluginReport; busy: boolean; onInstall(a: AnyPluginAction): void }) {
  const t = useT();
  const [id, setId] = useState("");
  const [scope, setScope] = useState<PluginScope>("user");
  const [available, setAvailable] = useState<AvailablePlugin[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = /^[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id.trim());
  const scopes: PluginScope[] = report.hasProject ? ["user", "project", "local"] : ["user"];

  async function loadAvailable() {
    setLoading(true);
    setError(null);
    try {
      setAvailable(await window.kitroom.listAvailablePlugins());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }

  const installed = new Set(report.plugins.filter((p) => p.changeScope === scope).map((p) => p.id));
  return (
    <section className="space-y-2">
      <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("plugins.install")}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input min-w-0 flex-1 font-mono text-xs"
          placeholder="name@marketplace"
          value={id}
          list="kitroom-available-plugins"
          onChange={(e) => setId(e.target.value)}
        />
        <datalist id="kitroom-available-plugins">
          {available?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.description ?? ""}
            </option>
          ))}
        </datalist>
        <select className="input text-xs" value={scope} onChange={(e) => setScope(e.target.value as PluginScope)}>
          {scopes.map((s) => (
            <option key={s} value={s}>
              {scopeLabel(t, s)}
            </option>
          ))}
        </select>
        <button className="btn" disabled={busy || !valid || installed.has(id.trim())} onClick={() => onInstall({ kind: "install", id: id.trim(), scope })}>
          {t("plugins.installButton")}
        </button>
        <button className="btn" disabled={loading} onClick={loadAvailable}>
          {t(loading ? "plugins.loading" : "plugins.showAvailable")}
        </button>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
      {available && <p className="text-xs text-neutral-500">{t("plugins.availableCount", { n: available.length })}</p>}
      <p className="text-xs text-neutral-500">{t("plugins.installNote")}</p>
    </section>
  );
}

function PluginRow({ plugin: p, open, busy, onAct, onToggle }: { plugin: PluginInfo; open: boolean; busy: boolean; onAct(a: AnyPluginAction): void; onToggle(): void }) {
  const t = useT();
  const counts = KINDS.filter((k) => p.components[k].length > 0);
  return (
    <li className="text-xs">
      <button className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-neutral-900" onClick={onToggle}>
        <span className="text-neutral-500">{open ? "▾" : "▸"}</span>
        <span className="font-medium text-neutral-200">{p.displayName ?? p.name}</span>
        <span className="text-neutral-500">@{p.marketplace}</span>
        <Badge className={p.enabled ? "border-emerald-800 text-emerald-300" : "border-neutral-700 text-neutral-500"}>{t(p.enabled ? "plugins.on" : "plugins.off")}</Badge>
        <Badge className="border-neutral-700 text-neutral-400">{scopeLabel(t, p.scope)}</Badge>
        {p.requiredByOrganization && <Badge className="border-sky-800 text-sky-300">{t("plugins.required")}</Badge>}
        {p.errors.length > 0 && <Badge className="border-red-800 text-red-300">{t("plugins.errors", { n: p.errors.length })}</Badge>}
        <span className="ml-auto shrink-0 text-neutral-500">
          {counts.map((k) => `${t(`plugins.kind.${k}`)} ${p.components[k].length}`).join(" · ") || (p.components.unreadable ? t("plugins.unreadable") : "")}
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-neutral-800 bg-neutral-950/40 px-8 py-3">
          {p.description && <p className="text-neutral-300">{p.description}</p>}
          <p className="text-neutral-500">
            {t("plugins.version", { v: p.version })}
            {p.projectPath && ` · ${p.projectPath}`}
          </p>
          {p.components.unreadable && <p className="text-neutral-500">{t("plugins.unreadable")}</p>}
          {KINDS.filter((k) => p.components[k].length > 0).map((k) => (
            <div key={k}>
              <span className="text-neutral-400">{t(`plugins.kind.${k}`)}: </span>
              <span className="text-neutral-200">{p.components[k].join(", ")}</span>
            </div>
          ))}
          {p.components.truncated && <p className="text-neutral-500">{t("plugins.truncated")}</p>}
          {[...p.errors, ...p.notes].map((m, i) => (
            <p key={i} className={i < p.errors.length ? "text-red-300" : "text-amber-300"}>
              {m}
            </p>
          ))}
          {p.changeScope ? (
            <div className="flex gap-2 pt-1">
              <button className="btn" disabled={busy} onClick={() => onAct({ kind: p.enabled ? "disable" : "enable", id: p.id, scope: p.changeScope! })}>
                {t(p.enabled ? "plugins.turnOff" : "plugins.turnOn")}
              </button>
              {p.origin !== "synced" && (
                <button className="btn" disabled={busy} onClick={() => onAct({ kind: "uninstall", id: p.id, scope: p.changeScope! })}>
                  {t("plugins.uninstall")}
                </button>
              )}
            </div>
          ) : (
            <p className="text-neutral-500">{t("plugins.cantChange")}</p>
          )}
        </div>
      )}
    </li>
  );
}

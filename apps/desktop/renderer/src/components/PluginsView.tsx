import { useCallback, useEffect, useState } from "react";
import { commandText, type ClaudePlugin, type ClaudePluginComponents, type ClaudePluginReport, type PluginOp, type PluginOpPlan, type PluginOpRecord, type PluginScope } from "@kitroom/model";
import { errorText } from "../format";
import { useT, type T } from "../i18n";

const SCOPES = ["user", "project", "local", "managed"] as const;
const scopeLabel = (t: T, scope: string) => ((SCOPES as readonly string[]).includes(scope) ? t(`plugins.scope.${scope as (typeof SCOPES)[number]}`) : scope);
const TARGETS: PluginScope[] = ["user", "project", "local"];

const PARTS: (keyof ClaudePluginComponents)[] = ["skills", "commands", "agents", "mcpServers", "hooks", "outputStyles"];

/**
 * Installed Claude Code plugins and known marketplaces (#5), and changes to them
 * through the official `claude plugin` command (#6, #7): every change is shown as
 * the exact command first, runs in the main process, and is recorded for undo.
 */
export function PluginsView({ shortPath }: { shortPath(path: string): string }) {
  const t = useT();
  const [report, setReport] = useState<ClaudePluginReport | null>(null);
  const [history, setHistory] = useState<PluginOpRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [target, setTarget] = useState<PluginScope>("user");
  const [plan, setPlan] = useState<PluginOpPlan | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [source, setSource] = useState("");
  const [openMkt, setOpenMkt] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [r, h] = await Promise.all([window.kitroom.getClaudePlugins(), window.kitroom.getPluginHistory()]);
    setReport(r);
    setHistory(h);
    setSelected((s) => (s && r.plugins.some((p) => p.id === s) ? s : (r.plugins[0]?.id ?? null)));
  }, []);

  useEffect(() => {
    reload().catch((e) => setError(errorText(e)));
  }, [reload]);

  const ask = async (op: PluginOp) => {
    setError(null);
    setNotice(null);
    try {
      setPlan(await window.kitroom.planPluginOp(op));
    } catch (e) {
      setError(errorText(e));
    }
  };
  const askUndo = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      setPlan(await window.kitroom.planPluginUndo(id));
    } catch (e) {
      setError(errorText(e));
    }
  };

  if (!report) return error ? <div className="px-5 py-4 text-xs text-red-300">{error}</div> : null;
  const current = report.plugins.find((p) => p.id === selected);
  const hasProject = Boolean(report.project);
  const scope: PluginScope = hasProject ? target : "user";
  const installedIds = new Set(report.plugins.map((p) => p.id));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-neutral-800 px-5 py-2.5 text-xs">
        <span className="text-neutral-400">{t("plugins.target")}</span>
        <div className="flex rounded-md border border-neutral-800 p-0.5">
          {TARGETS.map((s) => (
            <button
              key={s}
              disabled={s !== "user" && !hasProject}
              onClick={() => setTarget(s)}
              className={`rounded px-2.5 py-0.5 disabled:opacity-40 ${scope === s ? "bg-neutral-800 text-neutral-100" : "text-neutral-500 hover:text-neutral-300"}`}
            >
              {t(`plugins.target.${s}`)}
            </button>
          ))}
        </div>
        {hasProject ? <span className="text-neutral-500">{shortPath(report.project!)}</span> : <span className="text-neutral-500">{t("plugins.target.noProject")}</span>}
      </div>
      {error && <p className="whitespace-pre-wrap px-5 pt-2 text-xs text-red-300">{error}</p>}
      {notice && <p className="px-5 pt-2 text-xs text-emerald-300">{notice}</p>}

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[340px] shrink-0 flex-col overflow-y-auto border-r border-neutral-800">
          <p className="px-4 pt-3 pb-2 text-xs leading-relaxed text-neutral-500">{t("plugins.intro")}</p>
          {report.plugins.length === 0 && <p className="px-4 py-2 text-xs text-neutral-500">{t("plugins.none")}</p>}
          <ul>
            {report.plugins.map((p) => (
              <li key={p.id}>
                <button
                  onClick={() => setSelected(p.id)}
                  className={`block w-full px-4 py-2 text-left ${p.id === selected ? "bg-neutral-800" : "hover:bg-neutral-900"}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] text-neutral-100">{p.name}</span>
                    <EnabledBadge plugin={p} />
                  </div>
                  <div className="mt-0.5 truncate text-xs text-neutral-500">
                    {p.marketplace}
                    {p.version && ` · ${p.version}`}
                  </div>
                </button>
              </li>
            ))}
          </ul>

          <h3 className="mt-4 border-t border-neutral-800 px-4 pt-3 text-xs font-medium text-neutral-300">{t("plugins.marketplaces")}</h3>
          {report.marketplaces.length === 0 && <p className="px-4 py-2 text-xs text-neutral-500">{t("plugins.noMarketplaces")}</p>}
          <ul>
            {report.marketplaces.map((m) => (
              <li key={m.name} className="px-4 py-1.5 text-xs">
                <div className="flex items-center gap-2">
                  <button className="text-left text-neutral-200 hover:underline" onClick={() => setOpenMkt(openMkt === m.name ? null : m.name)}>
                    {openMkt === m.name ? "▾" : "▸"} {m.name}
                  </button>
                  <span className="text-neutral-500">· {t("plugins.installedCount", { n: m.installed })}</span>
                  <span className="ml-auto flex gap-1">
                    <SmallButton onClick={() => void ask({ kind: "marketplaceUpdate", name: m.name })}>{t("plugins.act.mktUpdate")}</SmallButton>
                    <SmallButton onClick={() => void ask({ kind: "marketplaceRemove", name: m.name })}>{t("plugins.act.mktRemove")}</SmallButton>
                  </span>
                </div>
                {m.source && <div className="truncate font-mono text-[11px] text-neutral-500" title={m.source}>{m.source}</div>}
                {(m.lastUpdated || m.autoUpdate !== undefined) && (
                  <div className="text-[11px] text-neutral-600">
                    {m.lastUpdated && t("plugins.updated", { time: new Date(m.lastUpdated).toLocaleDateString() })}
                    {m.autoUpdate !== undefined && ` · ${t(m.autoUpdate ? "plugins.autoUpdateOn" : "plugins.autoUpdateOff")}`}
                  </div>
                )}
                {openMkt === m.name && (
                  <ul className="mt-1 space-y-1 border-l border-neutral-800 pl-2">
                    <li className="text-[11px] text-neutral-500">{t("plugins.available")}</li>
                    {m.available.map((a) => {
                      const id = `${a.name}@${m.name}`;
                      return (
                        <li key={a.name} className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-neutral-300">{a.name}</div>
                            {a.description && <div className="truncate text-[11px] text-neutral-500" title={a.description}>{a.description}</div>}
                          </div>
                          {installedIds.has(id) ? (
                            <span className="text-[11px] text-neutral-500">{t("plugins.installedMark")}</span>
                          ) : (
                            <SmallButton onClick={() => void ask({ kind: "install", plugin: id, scope })}>{t("plugins.act.install")}</SmallButton>
                          )}
                        </li>
                      );
                    })}
                    {m.available.length === 0 && <li className="text-neutral-600">—</li>}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <form
            className="flex gap-1 px-4 py-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (source.trim()) void ask({ kind: "marketplaceAdd", source: source.trim(), scope });
            }}
          >
            <input className="input min-w-0 flex-1 py-1 text-xs" value={source} onChange={(e) => setSource(e.target.value)} placeholder={t("plugins.addPlaceholder")} aria-label={t("plugins.addMarketplace")} />
            <button className="btn py-1 text-xs" disabled={!source.trim()}>
              {t("plugins.act.mktAdd")}
            </button>
          </form>

          {history.length > 0 && (
            <>
              <h3 className="mt-2 border-t border-neutral-800 px-4 pt-3 text-xs font-medium text-neutral-300">{t("plugins.history")}</h3>
              <ul className="pb-3">
                {history.slice(0, 10).map((h) => (
                  <li key={h.id} className="flex items-center gap-2 px-4 py-1 text-[11px]">
                    <span className={`min-w-0 flex-1 truncate font-mono ${h.undoneAt ? "text-neutral-600 line-through" : "text-neutral-400"}`} title={h.command}>
                      {h.command.replace(/^claude plugin /, "").replace(/ --json$/, "")}
                    </span>
                    {h.undoneAt ? (
                      <span className="text-neutral-600">{t("plugins.undone")}</span>
                    ) : h.reverse ? (
                      <SmallButton onClick={() => void askUndo(h.id)}>{t("plugins.undo")}</SmallButton>
                    ) : (
                      <span className="text-neutral-600">{t("plugins.noUndo")}</span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>

        <section className="min-w-0 flex-1 overflow-y-auto px-5 py-4">
          {current ? (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-medium text-neutral-100">{current.name}</h2>
                <p className="mt-0.5 font-mono text-xs text-neutral-500">{current.id}</p>
                {current.description && <p className="mt-2 text-[13px] text-neutral-300">{current.description}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
                <span>
                  {current.enabled ? t(current.enabled.value ? "plugins.enabledFrom" : "plugins.disabledFrom", { from: t(`plugins.from.${current.enabled.from}`) }) : t("plugins.enabledUnset")}
                </span>
                <span className="flex gap-1">
                  <SmallButton onClick={() => void ask({ kind: "enable", plugin: current.id, scope })}>{t("plugins.act.enable")}</SmallButton>
                  <SmallButton onClick={() => void ask({ kind: "disable", plugin: current.id, scope })}>{t("plugins.act.disable")}</SmallButton>
                </span>
                <span className="text-neutral-600">({t(`plugins.target.${scope}`)})</span>
              </div>
              <div>
                <h3 className="text-xs font-medium text-neutral-300">{t("plugins.installs")}</h3>
                <ul className="mt-1 space-y-1 text-xs text-neutral-400">
                  {current.installs.map((i, n) => {
                    const own = (TARGETS as string[]).includes(i.scope) && (i.scope === "user" || i.projectPath === report.project);
                    return (
                      <li key={n} className="flex flex-wrap items-center gap-2">
                        <span>
                          {scopeLabel(t, i.scope)}
                          {i.version && ` · ${i.version}`}
                          {i.projectPath && ` · ${shortPath(i.projectPath)}`}
                        </span>
                        {own && (
                          <span className="flex gap-1">
                            <SmallButton onClick={() => void ask({ kind: "update", plugin: current.id, scope: i.scope as PluginScope })}>{t("plugins.act.update")}</SmallButton>
                            <SmallButton onClick={() => void ask({ kind: "uninstall", plugin: current.id, scope: i.scope as PluginScope })}>{t("plugins.act.uninstall")}</SmallButton>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
              {current.problem && <p className="text-xs text-amber-400">{t(`plugins.problem.${current.problem}`)}</p>}
              {current.components && (
                <div className="grid grid-cols-2 gap-4">
                  {PARTS.map((k) => (
                    <div key={k}>
                      <h3 className="text-xs font-medium text-neutral-300">
                        {t(`plugins.part.${k}`)} <span className="text-neutral-500">{current.components![k].length}</span>
                      </h3>
                      <ul className="mt-1 space-y-0.5 font-mono text-xs text-neutral-400">
                        {current.components![k].map((x) => (
                          <li key={x}>{k === "skills" || k === "commands" || k === "agents" ? `${current.name}:${x}` : x}</li>
                        ))}
                        {current.components![k].length === 0 && <li className="text-neutral-600">—</li>}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              <p className="border-t border-neutral-800 pt-3 text-xs text-neutral-500">{t("plugins.manageHint")}</p>
            </div>
          ) : (
            <p className="text-xs text-neutral-500">{t("plugins.pick")}</p>
          )}
        </section>
      </div>

      {plan && (
        <ConfirmPlan
          plan={plan}
          shortPath={shortPath}
          onClose={() => setPlan(null)}
          onDone={async (record) => {
            setPlan(null);
            setNotice(t("plugins.done", { command: record.command }));
            await reload().catch((e) => setError(errorText(e)));
          }}
        />
      )}
    </div>
  );
}

function ConfirmPlan({
  plan,
  shortPath,
  onClose,
  onDone,
}: {
  plan: PluginOpPlan;
  shortPath(path: string): string;
  onClose(): void;
  onDone(record: PluginOpRecord): void;
}) {
  const t = useT();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      onDone(await window.kitroom.runPluginOp(plan.id));
    } catch (e) {
      setError(errorText(e));
      setRunning(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" role="dialog" aria-modal="true">
      <div className="w-[600px] max-w-[92vw] rounded-lg border border-neutral-700 bg-neutral-950 p-5 text-xs">
        <h2 className="text-sm font-medium text-neutral-100">{t("plugins.confirm.title")}</h2>
        <pre className="mt-3 whitespace-pre-wrap break-all rounded bg-neutral-900 px-3 py-2 font-mono text-[12px] text-neutral-100">{plan.command}</pre>
        <p className="mt-2 text-neutral-500">{t("plugins.confirm.in", { dir: shortPath(plan.cwd) })}</p>
        <h3 className="mt-3 font-medium text-neutral-300">{t("plugins.confirm.files")}</h3>
        <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-neutral-400">
          {plan.files.map((f) => (
            <li key={f}>{shortPath(f)}</li>
          ))}
        </ul>
        <p className="mt-3 text-neutral-400">{plan.reverse ? t("plugins.confirm.undo", { command: commandText(plan.reverse) }) : t("plugins.confirm.noUndo")}</p>
        <ul className="mt-2 list-disc space-y-0.5 pl-4 text-neutral-500">
          {plan.notes.map((n) => (
            <li key={n} className={n === "team" ? "text-amber-300" : undefined}>
              {t(`plugins.note.${n}` as Parameters<T>[0])}
            </li>
          ))}
        </ul>
        {error && <p className="mt-3 whitespace-pre-wrap text-red-300">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn" onClick={onClose} disabled={running}>
            {t("action.cancel")}
          </button>
          <button className="btn-primary" onClick={() => void run()} disabled={running}>
            {running ? t("plugins.confirm.running") : t("plugins.confirm.run")}
          </button>
        </div>
      </div>
    </div>
  );
}

function SmallButton({ onClick, children }: { onClick(): void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="rounded border border-neutral-700 px-1.5 py-px text-[11px] text-neutral-300 hover:border-neutral-500">
      {children}
    </button>
  );
}

function EnabledBadge({ plugin }: { plugin: ClaudePlugin }) {
  const t = useT();
  if (!plugin.enabled) return null;
  return (
    <span className={`rounded px-1.5 text-[10px] ${plugin.enabled.value ? "bg-emerald-900/50 text-emerald-300" : "bg-neutral-800 text-neutral-400"}`}>
      {t(plugin.enabled.value ? "plugins.on" : "plugins.off")}
    </span>
  );
}

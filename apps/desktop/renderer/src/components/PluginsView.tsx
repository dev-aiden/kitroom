import { useEffect, useState } from "react";
import type { ClaudePlugin, ClaudePluginComponents, ClaudePluginReport } from "@kitroom/model";
import { errorText } from "../format";
import { useT, type T } from "../i18n";

const SCOPES = ["user", "project", "local", "managed"] as const;
const scopeLabel = (t: T, scope: string) => ((SCOPES as readonly string[]).includes(scope) ? t(`plugins.scope.${scope as (typeof SCOPES)[number]}`) : scope);

const PARTS: (keyof ClaudePluginComponents)[] = ["skills", "commands", "agents", "mcpServers", "hooks", "outputStyles"];

/** Installed Claude Code plugins and known marketplaces (#5). Read-only: changes go through Claude Code. */
export function PluginsView({ shortPath }: { shortPath(path: string): string }) {
  const t = useT();
  const [report, setReport] = useState<ClaudePluginReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    window.kitroom
      .getClaudePlugins()
      .then((r) => {
        setReport(r);
        setSelected(r.plugins[0]?.id ?? null);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  if (error) return <div className="px-5 py-4 text-xs text-red-300">{error}</div>;
  if (!report) return null;
  const current = report.plugins.find((p) => p.id === selected);

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-[320px] shrink-0 flex-col overflow-y-auto border-r border-neutral-800">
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
        <ul className="pb-3">
          {report.marketplaces.map((m) => (
            <li key={m.name} className="px-4 py-1.5 text-xs">
              <div className="text-neutral-200">
                {m.name} <span className="text-neutral-500">· {t("plugins.installedCount", { n: m.installed })}</span>
              </div>
              {m.source && <div className="truncate font-mono text-[11px] text-neutral-500" title={m.source}>{m.source}</div>}
              {(m.lastUpdated || m.autoUpdate !== undefined) && (
                <div className="text-[11px] text-neutral-600">
                  {m.lastUpdated && t("plugins.updated", { time: new Date(m.lastUpdated).toLocaleDateString() })}
                  {m.autoUpdate !== undefined && ` · ${t(m.autoUpdate ? "plugins.autoUpdateOn" : "plugins.autoUpdateOff")}`}
                </div>
              )}
            </li>
          ))}
        </ul>
      </aside>

      <section className="min-w-0 flex-1 overflow-y-auto px-5 py-4">
        {current ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-medium text-neutral-100">{current.name}</h2>
              <p className="mt-0.5 font-mono text-xs text-neutral-500">{current.id}</p>
              {current.description && <p className="mt-2 text-[13px] text-neutral-300">{current.description}</p>}
            </div>
            <div className="text-xs text-neutral-400">
              {current.enabled ? t(current.enabled.value ? "plugins.enabledFrom" : "plugins.disabledFrom", { from: t(`plugins.from.${current.enabled.from}`) }) : t("plugins.enabledUnset")}
            </div>
            <div>
              <h3 className="text-xs font-medium text-neutral-300">{t("plugins.installs")}</h3>
              <ul className="mt-1 space-y-0.5 text-xs text-neutral-400">
                {current.installs.map((i, n) => (
                  <li key={n}>
                    {scopeLabel(t, i.scope)}
                    {i.version && ` · ${i.version}`}
                    {i.projectPath && ` · ${shortPath(i.projectPath)}`}
                  </li>
                ))}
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

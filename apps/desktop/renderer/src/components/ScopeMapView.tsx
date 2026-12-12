import { useEffect, useMemo, useState } from "react";
import type { ScopeItemKind, ScopeMap, ScopePlace, ScopeRow, ToolId } from "@kitroom/model";
import { errorText } from "../format";
import { useT } from "../i18n";

const KINDS: ScopeItemKind[] = ["skill", "agent", "mcp"];
const TOOL_SHORT: Record<ToolId, string> = { claude: "Claude", codex: "Codex", copilot: "Copilot", antigravity: "Antigravity" };

/** In a project: the global places, minus plugins turned off there, plus what the project adds. */
function effective(row: ScopeRow, project: string): ScopePlace[] {
  const own = row.projects[project] ?? [];
  const off = new Set(own.filter((p) => p.via === "pluginOff").map((p) => `${p.tool}\0${p.plugin}`));
  return [...row.global.filter((p) => !(p.via === "plugin" && off.has(`${p.tool}\0${p.plugin}`))), ...own.filter((p) => p.via !== "pluginOff")];
}

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * Where skills, agents and MCP servers apply (#8, #9): one row per item, a
 * column for the global scope and one per project Kitroom has opened.
 * Read-only; pick a project to see only what is used there.
 */
export function ScopeMapView({ tools, shortPath }: { tools: ToolId[]; shortPath(path: string): string }) {
  const t = useT();
  const [map, setMap] = useState<ScopeMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<ScopeItemKind>("skill");
  const [focus, setFocus] = useState<string>("");
  const [query, setQuery] = useState("");
  const toolKey = tools.join(",");

  useEffect(() => {
    setMap(null);
    window.kitroom
      .getScopeMap(tools)
      .then(setMap)
      .catch((e) => setError(errorText(e)));
  }, [toolKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    if (!map) return [];
    const q = query.trim().toLowerCase();
    return map.rows.filter((r) => r.kind === kind && (!q || r.name.toLowerCase().includes(q)) && (!focus || effective(r, focus).length > 0));
  }, [map, kind, focus, query]);

  if (error) return <div className="px-5 py-4 text-xs text-red-300">{error}</div>;
  if (!map) return <div className="px-5 py-4 text-xs text-neutral-500">{t("overview.loading")}</div>;
  const columns = focus ? [focus] : map.projects;
  const count = (k: ScopeItemKind) => map.rows.filter((r) => r.kind === k).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-neutral-800 px-5 py-2.5">
        <div className="flex rounded-md border border-neutral-800 p-0.5">
          {KINDS.map((k) => (
            <button
              key={k}
              onClick={() => setKind(k)}
              className={`rounded px-2.5 py-0.5 text-xs ${kind === k ? "bg-neutral-800 text-neutral-100" : "text-neutral-500 hover:text-neutral-300"}`}
            >
              {t(`scopeMap.kind.${k}`)} <span className="text-neutral-500">{count(k)}</span>
            </button>
          ))}
        </div>
        <select className="input w-auto py-1 text-xs" value={focus} onChange={(e) => setFocus(e.target.value)}>
          <option value="">{t("scopeMap.allProjects")}</option>
          {map.projects.map((p) => (
            <option key={p} value={p}>
              {t("scopeMap.onlyIn", { project: shortPath(p) })}
            </option>
          ))}
        </select>
        <input className="input w-48 py-1 text-xs" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("scopeMap.search")} />
        <p className="ml-auto text-xs text-neutral-500">{t("scopeMap.legend")}</p>
      </div>

      {map.projects.length === 0 && <p className="px-5 pt-3 text-xs text-neutral-500">{t("scopeMap.noProjects")}</p>}
      {map.missing > 0 && <p className="px-5 pt-3 text-xs text-neutral-500">{t("scopeMap.missing", { n: map.missing })}</p>}

      <div className="min-h-0 flex-1 overflow-auto px-5 py-3">
        {rows.length === 0 ? (
          <p className="text-xs text-neutral-500">{t("scopeMap.empty")}</p>
        ) : (
          <table className="border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-20 min-w-[220px] bg-neutral-950 py-1.5 pr-4 text-left font-medium text-neutral-300">{t(`scopeMap.kind.${kind}`)}</th>
                <th className="sticky top-0 z-10 min-w-[120px] bg-neutral-950 px-3 py-1.5 text-left font-medium text-neutral-300">{t("scopeMap.global")}</th>
                {columns.map((p) => (
                  <th key={p} className="sticky top-0 z-10 min-w-[120px] bg-neutral-950 px-3 py-1.5 text-left font-medium text-neutral-300" title={shortPath(p)}>
                    <button className="hover:text-neutral-100 hover:underline" onClick={() => setFocus(focus === p ? "" : p)}>
                      {baseName(p)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} className="hover:bg-neutral-900/60">
                  <td className="sticky left-0 border-t border-neutral-800 bg-neutral-950 py-1.5 pr-4 font-mono text-neutral-200">{r.name}</td>
                  <td className="border-t border-neutral-800 px-3 py-1.5">
                    <Places places={r.global} />
                  </td>
                  {columns.map((p) => (
                    <td key={p} className="border-t border-neutral-800 px-3 py-1.5">
                      {r.projects[p]?.length ? <Places places={r.projects[p]!} /> : r.global.length ? <span className="text-neutral-600">{t("scopeMap.inherited")}</span> : null}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function Places({ places }: { places: ScopePlace[] }) {
  const t = useT();
  return (
    <div className="flex flex-wrap gap-1">
      {places.map((p, i) => (
        <span
          key={i}
          title={p.plugin ? t("scopeMap.fromPlugin", { plugin: p.plugin }) : undefined}
          className={`rounded px-1.5 py-px ${
            p.via === "pluginOff" ? "bg-amber-950/60 text-amber-300" : p.via === "plugin" ? "bg-violet-950/60 text-violet-300" : "bg-neutral-800 text-neutral-300"
          }`}
        >
          {TOOL_SHORT[p.tool]}
          {p.via === "plugin" && ` · ${t("scopeMap.plugin")}`}
          {p.via === "pluginOff" && ` · ${t("scopeMap.pluginOff")}`}
          {p.via === "local" && ` · ${t("scopeMap.local")}`}
        </span>
      ))}
    </div>
  );
}

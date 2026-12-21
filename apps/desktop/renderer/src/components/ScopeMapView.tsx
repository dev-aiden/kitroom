import { useEffect, useMemo, useState } from "react";
import type { ProjectOff, ScopeItemKind, ScopeMap, ScopePlace, ScopeRow, ToolId } from "@kitroom/model";
import { errorText } from "../format";
import { useT } from "../i18n";

const KINDS: ScopeItemKind[] = ["skill", "agent", "mcp"];
const TOOL_SHORT: Record<ToolId, string> = { claude: "Claude", codex: "Codex", copilot: "Copilot", antigravity: "Antigravity" };

/** In a project: the global places, minus plugins and items turned off there, plus what the project adds. */
function effective(row: ScopeRow, project: string): ScopePlace[] {
  const own = row.projects[project] ?? [];
  const off = new Set(own.filter((p) => p.via === "pluginOff").map((p) => `${p.tool}\0${p.plugin}`));
  const toolOff = new Set(own.filter((p) => p.via === "off").map((p) => p.tool));
  return [
    ...row.global.filter((p) => !(p.via === "plugin" && off.has(`${p.tool}\0${p.plugin}`)) && !(p.via === "global" && toolOff.has(p.tool))),
    ...own.filter((p) => p.via !== "pluginOff" && p.via !== "off"),
  ];
}

/** Tools that can turn this global item off per project (#10), with whether Kitroom's copy has it off now. */
function switches(row: ScopeRow, off: ProjectOff | null): { tool: ToolId; off: boolean; can: boolean }[] {
  if (row.kind === "agent" || row.name.includes(":")) return [];
  const tools = [...new Set(row.global.filter((p) => p.via === "global").map((p) => p.tool))].filter((x) => x === "claude" || x === "codex");
  return tools.map((tool) => {
    if (tool === "codex" && row.kind === "skill") return { tool, off: false, can: false };
    const list = tool === "claude" ? (row.kind === "skill" ? off?.claude?.skills : off?.claude?.mcp) : off?.codex?.mcp;
    return { tool, off: Boolean(list?.includes(row.name)), can: true };
  });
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
  const [off, setOff] = useState<ProjectOff | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const toolKey = tools.join(",");

  useEffect(() => {
    setMap(null);
    window.kitroom
      .getScopeMap(tools)
      .then((m) => {
        setMap(m);
        if (m.current) void window.kitroom.getProjectOff().then(setOff).catch(() => setOff(null));
      })
      .catch((e) => setError(errorText(e)));
  }, [toolKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const editing = Boolean(map?.current && focus === map.current);
  const rows = useMemo(() => {
    if (!map) return [];
    const q = query.trim().toLowerCase();
    return map.rows.filter(
      (r) =>
        r.kind === kind &&
        (!q || r.name.toLowerCase().includes(q)) &&
        (!focus || effective(r, focus).length > 0 || (editing && switches(r, off).length > 0)),
    );
  }, [map, kind, focus, query, editing, off]);

  const toggle = async (row: ScopeRow, tool: ToolId, value: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setOff(await window.kitroom.setProjectOff({ tool, kind: row.kind as "skill" | "mcp", name: row.name, off: value }));
      setSaved(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (error && !map) return <div className="px-5 py-4 text-xs text-red-300">{error}</div>;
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
      {editing && kind !== "agent" && <p className="px-5 pt-3 text-xs text-neutral-500">{t("scopeMap.offNote")}</p>}
      {saved && editing && <p className="px-5 pt-2 text-xs text-emerald-300">{t("scopeMap.offSaved")}</p>}
      {error && <p className="px-5 pt-2 text-xs text-red-300">{error}</p>}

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
                {editing && kind !== "agent" && (
                  <th className="sticky top-0 z-10 min-w-[160px] bg-neutral-950 px-3 py-1.5 text-left font-medium text-neutral-300">{t("scopeMap.offColumn")}</th>
                )}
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
                      <div className="flex flex-wrap items-center gap-1">
                        {r.projects[p]?.length ? <Places places={r.projects[p]!} /> : null}
                        {effective(r, p).some((g) => r.global.includes(g)) && <span className="text-neutral-600">{t("scopeMap.inherited")}</span>}
                      </div>
                    </td>
                  ))}
                  {editing && kind !== "agent" && (
                    <td className="border-t border-neutral-800 px-3 py-1.5">
                      <div className="flex flex-wrap gap-1">
                        {switches(r, off).map((s) => {
                          const onDisk = (r.projects[map.current!] ?? []).some((x) => x.tool === s.tool && x.via === "off");
                          if (!s.can) {
                            return (
                              <span key={s.tool} className="text-neutral-600" title={t("scopeMap.codexSkillNo")}>
                                {TOOL_SHORT[s.tool]} —
                              </span>
                            );
                          }
                          return (
                            <button
                              key={s.tool}
                              disabled={busy}
                              onClick={() => void toggle(r, s.tool, !s.off)}
                              title={onDisk !== s.off ? t("scopeMap.offPending") : undefined}
                              className={`rounded border px-1.5 py-px ${
                                s.off ? "border-red-900 bg-red-950/50 text-red-300" : "border-neutral-700 text-neutral-300 hover:border-neutral-500"
                              } ${onDisk !== s.off ? "border-dashed" : ""}`}
                            >
                              {s.off ? t("scopeMap.turnOn", { tool: TOOL_SHORT[s.tool] }) : t("scopeMap.turnOff", { tool: TOOL_SHORT[s.tool] })}
                              {onDisk !== s.off && " *"}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                  )}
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
            p.via === "off" ? "bg-red-950/60 text-red-300" : p.via === "pluginOff" ? "bg-amber-950/60 text-amber-300" : p.via === "plugin" ? "bg-violet-950/60 text-violet-300" : "bg-neutral-800 text-neutral-300"
          }`}
        >
          {TOOL_SHORT[p.tool]}
          {p.via === "plugin" && ` · ${t("scopeMap.plugin")}`}
          {p.via === "pluginOff" && ` · ${t("scopeMap.pluginOff")}`}
          {p.via === "local" && ` · ${t("scopeMap.local")}`}
          {p.via === "off" && ` · ${t("scopeMap.off")}`}
        </span>
      ))}
    </div>
  );
}

// Where skills, agents and MCP servers are in effect (#8, #9). Read-only: the main
// process reads the tools' own files and sends names and origins only.
import { useEffect, useState } from "react";
import type { ItemPlace, ProjectReach, ReachItem, ReachKind } from "../../../shared/api";
import { errorText } from "../format";
import { useT, type MessageKey } from "../i18n";
import { Badge } from "./Badges";
import { TOOL_LABEL } from "./Form";

const KINDS: ReachKind[] = ["skill", "agent", "mcp"];
const KIND_TITLE: Record<ReachKind, MessageKey> = { skill: "parity.kind.skill", agent: "parity.kind.agent", mcp: "parity.kind.mcp" };
const KIND_LABEL: Record<ReachKind, MessageKey> = { skill: "kind.skill", agent: "kind.agent", mcp: "kind.mcp" };

export function ReachDialog({ project, shortPath, onClose }: { project: string | null; shortPath(path: string): string; onClose(): void }) {
  const t = useT();
  const [tab, setTab] = useState<"project" | "item">("project");
  const [projects, setProjects] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.kitroom
      .reachProjects()
      .then(setProjects)
      .catch((e) => setError(errorText(e)));
  }, []);

  const tabButton = (value: "project" | "item", label: string) => (
    <button
      className={`rounded px-2.5 py-0.5 text-xs ${tab === value ? "bg-neutral-800 text-neutral-100" : "text-neutral-500 hover:text-neutral-300"}`}
      onClick={() => setTab(value)}
    >
      {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/75 p-8 backdrop-blur-[1px]">
      <div className="flex max-h-full w-full max-w-3xl flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl">
        <header className="border-b border-neutral-800 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-100">{t("reach.title")}</h2>
          <p className="mt-1 text-xs text-neutral-400">{t("reach.intro")}</p>
          <div className="mt-3 flex w-fit rounded-md border border-neutral-800 p-0.5">
            {tabButton("project", t("reach.byProject"))}
            {tabButton("item", t("reach.byItem"))}
          </div>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          {projects === null ? (
            !error && <p className="text-xs text-neutral-500">{t("reach.loading")}</p>
          ) : tab === "project" ? (
            <ByProject projects={projects} initial={project} shortPath={shortPath} onError={setError} />
          ) : (
            <ByItem shortPath={shortPath} onError={setError} />
          )}
        </div>
        <footer className="flex items-center gap-2 border-t border-neutral-800 px-5 py-3">
          {error ? <span className="mr-auto text-xs text-red-400">{error}</span> : <span className="mr-auto" />}
          <button className="btn-primary" onClick={onClose}>
            {t("action.close")}
          </button>
        </footer>
      </div>
    </div>
  );
}

function ByProject({ projects, initial, shortPath, onError }: { projects: string[]; initial: string | null; shortPath(path: string): string; onError(e: string | null): void }) {
  const t = useT();
  const [picked, setPicked] = useState<string>(initial && projects.includes(initial) ? initial : (projects[0] ?? ""));
  const [report, setReport] = useState<ProjectReach | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!picked) return;
    let live = true;
    setBusy(true);
    setReport(null);
    onError(null);
    window.kitroom
      .reachProject(picked)
      .then((r) => live && setReport(r))
      .catch((e) => live && onError(errorText(e)))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [picked, onError]);

  if (projects.length === 0) return <p className="text-xs text-neutral-500">{t("reach.noProjects")}</p>;
  const twice = report ? repeated(report.items) : new Set<string>();
  return (
    <>
      <label className="flex items-center gap-2 text-xs text-neutral-400">
        {t("reach.project")}
        <select className="input min-w-0 flex-1 py-0.5 text-xs" value={picked} onChange={(e) => setPicked(e.target.value)}>
          {projects.map((p) => (
            <option key={p} value={p}>
              {shortPath(p)}
            </option>
          ))}
        </select>
      </label>
      {busy && <p className="text-xs text-neutral-500">{t("reach.loading")}</p>}
      {report?.pluginError && <p className="text-xs text-amber-300">{t("reach.pluginError", { error: report.pluginError })}</p>}
      {report &&
        KINDS.map((kind) => {
          const items = report.items.filter((i) => i.kind === kind);
          return (
            <section key={kind} className="space-y-1">
              <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">
                {t(KIND_TITLE[kind])} <span className="normal-case tracking-normal">{items.length}</span>
              </h3>
              {items.length === 0 ? (
                <p className="text-xs text-neutral-500">{t("reach.none")}</p>
              ) : (
                <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
                  {items.map((i) => (
                    <li key={`${i.tool}:${i.from}:${i.plugin ?? ""}:${i.name}`} className="flex items-center gap-2 px-2 py-1 text-xs">
                      <span className="min-w-0 truncate text-neutral-200">{i.name}</span>
                      <Badge className="border-neutral-700 text-neutral-400">{TOOL_LABEL[i.tool]}</Badge>
                      <FromBadge from={i.from} plugin={i.plugin} />
                      {i.kitroom && <Badge className="border-neutral-700 text-neutral-400">Kitroom</Badge>}
                      {!i.enabled && <Badge className="border-neutral-700 text-neutral-500">{t("reach.off")}</Badge>}
                      {twice.has(key(i)) && <span className="ml-auto shrink-0 text-amber-300">{t("reach.twice")}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      {twice.size > 0 && <p className="text-xs text-neutral-500">{t("reach.twiceNote")}</p>}
    </>
  );
}

function ByItem({ shortPath, onError }: { shortPath(path: string): string; onError(e: string | null): void }) {
  const t = useT();
  const [kind, setKind] = useState<ReachKind>("skill");
  const [name, setName] = useState("");
  const [names, setNames] = useState<Record<ReachKind, string[]> | null>(null);
  const [places, setPlaces] = useState<{ name: string; list: ItemPlace[] } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    window.kitroom
      .reachNames()
      .then(setNames)
      .catch((e) => onError(errorText(e)));
  }, [onError]);

  async function show() {
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    onError(null);
    try {
      setPlaces({ name: n, list: await window.kitroom.reachItem(kind, n) });
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex items-center gap-2 text-xs text-neutral-400">
        <select
          className="input py-0.5 text-xs"
          aria-label={t("reach.kind")}
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as ReachKind);
            setPlaces(null);
          }}
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(KIND_LABEL[k])}
            </option>
          ))}
        </select>
        <input
          className="input min-w-0 flex-1 py-0.5 text-xs"
          aria-label={t("reach.name")}
          placeholder={t("reach.name")}
          list="reach-names"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && show()}
        />
        <datalist id="reach-names">
          {names?.[kind].map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <button className="btn-primary" disabled={busy || !name.trim()} onClick={show}>
          {t(busy ? "reach.loading" : "reach.show")}
        </button>
      </div>
      {places &&
        (places.list.length === 0 ? (
          <p className="text-xs text-neutral-500">{t("reach.notFound")}</p>
        ) : (
          <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
            {places.list.map((p) => (
              <li key={`${p.project ?? ""}:${p.tool}:${p.from}`} className="flex items-center gap-2 px-2 py-1 text-xs">
                <span className="min-w-0 truncate text-neutral-200">{p.project ? shortPath(p.project) : t("reach.global")}</span>
                <Badge className="border-neutral-700 text-neutral-400">{TOOL_LABEL[p.tool]}</Badge>
                <FromBadge from={p.from} />
                {p.kitroom && <Badge className="border-neutral-700 text-neutral-400">Kitroom</Badge>}
                {!p.enabled && <Badge className="border-neutral-700 text-neutral-500">{t("reach.off")}</Badge>}
              </li>
            ))}
          </ul>
        ))}
      <p className="text-xs text-neutral-500">{t("reach.itemNote")}</p>
    </>
  );
}

function FromBadge({ from, plugin }: { from: ReachItem["from"]; plugin?: string }) {
  const t = useT();
  const label = from === "plugin" ? t("reach.from.plugin", { id: plugin ?? "" }) : t(`reach.from.${from}` as MessageKey);
  return <Badge className="border-neutral-700 text-neutral-400">{label}</Badge>;
}

const key = (i: ReachItem) => `${i.kind}:${i.tool}:${i.name}`;

/** Names one tool gets from more than one place. */
function repeated(items: ReachItem[]): Set<string> {
  const seen = new Map<string, number>();
  for (const i of items) seen.set(key(i), (seen.get(key(i)) ?? 0) + 1);
  return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
}

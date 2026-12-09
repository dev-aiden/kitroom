// Every apply of the current scope, newest first (#42): what each one changed,
// file by file, with undo for one apply or "back to right after this one".
import { useState } from "react";
import type { ApplyDetail, ApplySummary } from "../../../shared/api";
import { errorText } from "../format";
import { useLang, useT } from "../i18n";
import { Badge } from "./Badges";
import { DiffView } from "./DiffView";

const ACTION_STYLE = {
  create: "border-emerald-800 text-emerald-300",
  modify: "border-amber-800 text-amber-300",
  delete: "border-red-800 text-red-300",
} as const;

export function TimelineDialog({
  history,
  shortPath,
  onUndo,
  onRestore,
  onClose,
}: {
  history: ApplySummary[];
  shortPath(path: string): string;
  onUndo(id: string): Promise<void>;
  onRestore(id: string): Promise<void>;
  onClose(): void;
}) {
  const t = useT();
  const lang = useLang();
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<ApplyDetail | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = history.filter((h) => !h.undoneAt);

  async function toggle(id: string) {
    if (open === id) return setOpen(null);
    setOpen(id);
    setDetail(null);
    setFile(null);
    try {
      setDetail(await window.kitroom.applyDetail(id));
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (open) setDetail(await window.kitroom.applyDetail(open));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function restore(h: ApplySummary) {
    const n = active.filter((x) => x.createdAt > h.createdAt).length;
    if (!confirm(t("timeline.restoreConfirm", { n, when: new Date(h.createdAt).toLocaleString(lang) }))) return;
    void run(() => onRestore(h.id));
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/75 p-8 backdrop-blur-[1px]">
      <div className="flex max-h-full w-full max-w-3xl flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl">
        <header className="border-b border-neutral-800 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-100">{t("timeline.title")}</h2>
          <p className="mt-1 text-xs text-neutral-400">{t("timeline.intro")}</p>
        </header>
        <ul className="min-h-0 flex-1 divide-y divide-neutral-800 overflow-y-auto">
          {history.length === 0 && <li className="px-5 py-4 text-sm text-neutral-500">{t("agents.historyEmpty")}</li>}
          {history.map((h) => {
            const later = active.some((x) => x.createdAt > h.createdAt);
            return (
              <li key={h.id} className="px-5 py-2.5">
                <div className="flex items-center gap-3 text-sm">
                  <button className="text-left text-neutral-200 hover:text-neutral-50" onClick={() => void toggle(h.id)}>
                    {open === h.id ? "▾" : "▸"} {new Date(h.createdAt).toLocaleString(lang)}
                  </button>
                  <span className="text-xs text-neutral-500">
                    {h.commandCount ? t("history.summary", { files: h.fileCount, commands: h.commandCount }) : t("agents.files", { n: h.fileCount })}
                  </span>
                  {h.undoneAt && <span className="text-xs text-neutral-600">{t("agents.undone")}</span>}
                  <span className="ml-auto flex gap-2">
                    {!h.undoneAt && later && (
                      <button className="btn py-0.5 text-xs" disabled={busy} onClick={() => restore(h)}>
                        {t("timeline.restore")}
                      </button>
                    )}
                    {!h.undoneAt && (
                      <button className="btn py-0.5 text-xs" disabled={busy} onClick={() => void run(() => onUndo(h.id))}>
                        {t("action.undo")}
                      </button>
                    )}
                  </span>
                </div>
                {open === h.id && (
                  <div className="mt-2 space-y-1">
                    {!detail ? (
                      <p className="text-xs text-neutral-500">{t("overview.loading")}</p>
                    ) : (
                      <>
                        {detail.files.map((f) => (
                          <div key={f.path}>
                            <button className="flex w-full items-center gap-2 text-left text-xs" onClick={() => setFile(file === f.path ? null : f.path)}>
                              <Badge className={ACTION_STYLE[f.action]}>{t(`action.${f.action}`)}</Badge>
                              <span className="break-all font-mono text-neutral-300">{shortPath(f.path)}</span>
                            </button>
                            {file === f.path && (
                              <div className="mt-1">
                                {f.afterUnknown && <p className="mb-1 text-[11px] text-neutral-500">{t("timeline.afterUnknown")}</p>}
                                <DiffView before={f.before} after={f.afterUnknown ? f.before : f.after} />
                              </div>
                            )}
                          </div>
                        ))}
                        {detail.commands.map((c) => (
                          <p key={c.name} className="text-xs text-neutral-400">
                            {t("timeline.mcpCommand", { name: c.name })}
                          </p>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <footer className="flex items-center gap-3 border-t border-neutral-800 px-5 py-3">
          {error ? <span className="flex-1 text-xs text-red-400">{error}</span> : <span className="flex-1 text-xs text-neutral-500">{t("timeline.footer")}</span>}
          <button className="btn-primary" onClick={onClose}>
            {t("action.close")}
          </button>
        </footer>
      </div>
    </div>
  );
}

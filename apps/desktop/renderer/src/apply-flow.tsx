// Preview → apply → undo flow shared by every editing screen (agents, skills,
// rules, MCP). One "Preview & apply" applies everything Kitroom manages.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ApplySummary, ChangeSet, DriftEntry } from "../../shared/api";
import type { ReloadAdvice, ReloadHow } from "@kitroom/model";
import { TOOL_LABEL } from "./components/Form";
import { PreviewDialog } from "./components/PreviewDialog";
import { TimelineDialog } from "./components/TimelineDialog";
import { errorText } from "./format";
import { useLang, useT, type T } from "./i18n";

/** Fired after Kitroom's own copy changed outside a view (e.g. "keep this version"): views reload. */
export const SOURCE_CHANGED = "kitroom:source-changed";
/** A notice to show once the reloaded view's flow starts. */
let carriedNotice: Notice | null = null;

export interface Notice {
  text: string;
  undoId?: string;
}

/** `onChanged` runs after an apply or undo changed tool files (e.g. to reload lists that depend on them). */
export function useApplyFlow(shortPath: (path: string) => string, onChanged?: () => void) {
  const t = useT();
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const lang = useLang();
  const [history, setHistory] = useState<ApplySummary[]>([]);
  const [notice, setNotice] = useState<Notice | null>(() => {
    const n = carriedNotice;
    carriedNotice = null;
    return n;
  });
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ChangeSet | null>(null);
  const [busy, setBusy] = useState(false);
  const [timeline, setTimeline] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const refreshHistory = useCallback(async () => setHistory(await window.kitroom.history()), []);
  const [drift, setDrift] = useState<DriftEntry[]>([]);
  const [driftOpen, setDriftOpen] = useState(false);
  const refreshDrift = useCallback(async () => setDrift(await window.kitroom.getDrift()), []);

  useEffect(() => {
    refreshHistory().catch((e) => setError(errorText(e)));
    refreshDrift().catch(() => setDrift([]));
    // Config files changed on disk: check again.
    return window.kitroom.onOverviewChanged(() => void refreshDrift().catch(() => setDrift([])));
  }, [refreshHistory, refreshDrift]);

  async function keepOutside(entry: DriftEntry) {
    if (!confirm(t("drift.keepConfirm", { path: shortPath(entry.path) }))) return;
    setError(null);
    try {
      await window.kitroom.adoptDrift(entry.path);
      await refreshDrift();
      changed.current?.();
      carriedNotice = { text: t("drift.kept", { path: shortPath(entry.path) }) };
      window.dispatchEvent(new Event(SOURCE_CHANGED));
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function openPreview() {
    setError(null);
    setPreviewError(null);
    setBusy(true);
    try {
      setPreview(await window.kitroom.previewApply());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function applyPreview() {
    if (!preview) return;
    setBusy(true);
    setPreviewError(null);
    try {
      const result = await window.kitroom.apply(preview.id);
      if (!result.ok) {
        setPreviewError(
          result.conflicts?.length
            ? t("preview.conflict", { files: result.conflicts.map((c) => (c.startsWith("/") || /^[A-Za-z]:/.test(c) ? shortPath(c) : c)).join(", ") })
            : result.expired
              ? t("preview.expired")
              : result.error,
        );
        return;
      }
      setPreview(null);
      await refreshHistory();
      await refreshDrift().catch(() => setDrift([]));
      changed.current?.();
      const n = result.manifest.fileCount + result.manifest.commandCount;
      setNotice({ text: t("agents.applied", { n }) + reloadText(result.reload ?? [], t), undoId: result.manifest.id });
    } catch (e) {
      setPreviewError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function undoApply(id: string) {
    try {
      const r = await window.kitroom.undo(id);
      await refreshHistory();
      await refreshDrift().catch(() => setDrift([]));
      changed.current?.();
      setNotice({
        text:
          t("agents.restored", { n: r.restored.length }) +
          (r.skipped.length ? " " + t("agents.keptEdited", { n: r.skipped.length, files: r.skipped.map(shortPath).join(", ") }) : ""),
      });
    } catch (e) {
      setError(errorText(e));
    }
  }

  /** Back to right after `id`: later applies are undone, newest first. */
  async function restoreToApply(id: string) {
    const r = await window.kitroom.restoreTo(id);
    await refreshHistory();
    await refreshDrift().catch(() => setDrift([]));
    changed.current?.();
    setNotice({
      text:
        t("timeline.restored", { n: r.undone.length }) +
        (r.skipped.length ? " " + t("agents.keptEdited", { n: r.skipped.length, files: r.skipped.map(shortPath).join(", ") }) : ""),
    });
  }

  const previewButton = (disabled: boolean, title?: string) => (
    <button className="btn-primary" onClick={openPreview} disabled={busy || disabled} title={title ?? t("agents.previewTip")}>
      {busy && !preview ? t("agents.preparing") : t("agents.preview")}
    </button>
  );

  const banners = (
    <>
      {notice && (
        <div className="flex items-center gap-3 border-b border-emerald-900 bg-emerald-950/40 px-5 py-2 text-xs text-emerald-200">
          <span>{notice.text}</span>
          {notice.undoId && (
            <button className="text-sky-300 hover:underline" onClick={() => undoApply(notice.undoId!)}>
              {t("action.undo")}
            </button>
          )}
          <button className="ml-auto text-neutral-500 hover:text-neutral-300" onClick={() => setNotice(null)}>
            {t("action.dismiss")}
          </button>
        </div>
      )}
      {error && <div className="border-b border-red-900 bg-red-950/50 px-5 py-2 text-xs text-red-300">{error}</div>}
      {drift.length > 0 && (
        <div className="border-b border-amber-900 bg-amber-950/40 px-5 py-2 text-xs text-amber-200">
          <div className="flex items-center gap-3">
            <span>{t("drift.banner", { n: drift.length })}</span>
            <button className="text-sky-300 hover:underline" onClick={() => setDriftOpen(!driftOpen)}>
              {driftOpen ? t("drift.hide") : t("drift.show")}
            </button>
            <button className="text-sky-300 hover:underline" onClick={openPreview} disabled={busy}>
              {t("drift.diff")}
            </button>
          </div>
          {driftOpen && (
            <ul className="mt-2 space-y-1">
              {drift.map((d) => (
                <li key={d.path} className="flex items-center gap-2">
                  <span className="break-all font-mono">{shortPath(d.path)}</span>
                  <span className="shrink-0 text-amber-300/80">{t(d.status === "deleted" ? "drift.deleted" : "drift.modified")}</span>
                  {d.target ? (
                    <button className="ml-auto shrink-0 text-sky-300 hover:underline" onClick={() => keepOutside(d)}>
                      {t("drift.keep")}
                    </button>
                  ) : (
                    <span className="ml-auto shrink-0 text-neutral-500">{t(d.status === "deleted" ? "drift.recreated" : "drift.noKeep")}</span>
                  )}
                </li>
              ))}
              <li className="pt-1 text-neutral-400">{t("drift.help")}</li>
            </ul>
          )}
        </div>
      )}
    </>
  );

  const historyList = (
    <section className="max-h-[40%] overflow-y-auto border-t border-neutral-800">
      <h3 className="sticky top-0 flex items-center bg-neutral-950 px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
        {t("agents.history")}
        {history.length > 0 && (
          <button className="ml-auto normal-case tracking-normal text-sky-400 hover:underline" onClick={() => setTimeline(true)}>
            {t("timeline.open")}
          </button>
        )}
      </h3>
      {history.length === 0 && <p className="px-3 pb-3 text-xs text-neutral-600">{t("agents.historyEmpty")}</p>}
      <ul>
        {history.slice(0, 10).map((h) => (
          <li key={h.id} className="flex items-center gap-2 px-3 py-1.5 text-xs">
            <span className="text-neutral-400">{new Date(h.createdAt).toLocaleString(lang)}</span>
            <span className="text-neutral-600">
              {h.commandCount ? t("history.summary", { files: h.fileCount, commands: h.commandCount }) : t("agents.files", { n: h.fileCount })}
            </span>
            {h.undoneAt ? (
              <span className="ml-auto text-neutral-600">{t("agents.undone")}</span>
            ) : (
              <button className="ml-auto text-sky-400 hover:underline" onClick={() => undoApply(h.id)}>
                {t("action.undo")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );

  const dialog = (
    <>
      {preview && (
        <PreviewDialog set={preview} busy={busy} error={previewError} shortPath={shortPath} onApply={applyPreview} onCancel={() => setPreview(null)} />
      )}
      {timeline && (
        <TimelineDialog history={history} shortPath={shortPath} onUndo={undoApply} onRestore={restoreToApply} onClose={() => setTimeline(false)} />
      )}
    </>
  );

  return { busy, setError, setNotice, previewButton, banners, historyList, dialog };
}

const HOW_ORDER: ReloadHow[] = ["live", "reloadSkills", "restart", "unknown"];

/** One sentence per tool with an open tab in Kitroom: what it picks up by itself and what needs a step (#13). */
function reloadText(advice: ReloadAdvice[], t: T): string {
  const tools = [...new Set(advice.map((a) => a.tool))];
  return tools
    .map((tool) => {
      const mine = advice.filter((a) => a.tool === tool);
      const parts = HOW_ORDER.filter((h) => mine.some((a) => a.how === h)).map((h) =>
        t(`reload.how.${h}` as const, { kinds: mine.filter((a) => a.how === h).map((a) => t(`reload.kind.${a.kind}` as const)).join(", ") }),
      );
      return " " + t("reload.tool", { tool: TOOL_LABEL[tool], parts: parts.join(" · ") });
    })
    .join("");
}

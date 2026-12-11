// The standard this scope follows (#30): a team's (or your own) bundle used as the
// base, with your settings on top. Adopting or updating goes through the bundle
// import; the tools change on the next "Preview & apply".
import { useCallback, useEffect, useState } from "react";
import type { StandardInfo, StandardReport, StandardReportItem, StandardStatus, WriteScope } from "../../../shared/api";
import { errorText } from "../format";
import { useLang, useT } from "../i18n";
import { Badge } from "./Badges";
import { DiffView } from "./DiffView";

const SINGLE = new Set(["rule", "permissions", "hooks", "general", "keybindings"]);
/** Shown first: what differs from the standard. */
const ORDER: StandardStatus[] = ["changed", "missing", "partial", "same"];
const STATUS_STYLE: Record<StandardStatus, string> = {
  changed: "border-amber-800 text-amber-300",
  missing: "border-rose-800 text-rose-300",
  partial: "border-sky-800 text-sky-300",
  same: "border-neutral-700 text-neutral-500",
};
const key = (i: { kind: string; id: string }) => `${i.kind}:${i.id}`;

export function StandardDialog({
  scope,
  onClose,
  onChoose,
}: {
  scope: WriteScope;
  onClose(changed: boolean): void;
  /** Opens a bundle file to adopt as (or update) the standard. */
  onChoose(): void;
}) {
  const t = useT();
  const lang = useLang();
  const [info, setInfo] = useState<StandardInfo | null | undefined>(undefined);
  const [report, setReport] = useState<StandardReport | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [showSame, setShowSame] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const i = await window.kitroom.standardInfo();
    setInfo(i);
    // The comparison (#31) only reads Kitroom's own lists; values stay hidden.
    if (i) setReport(await window.kitroom.standardReport());
  }, []);
  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  async function stop() {
    if (!info || !confirm(t("standard.stopConfirm", { name: info.name || t("bundle.unnamed") }))) return;
    setBusy(true);
    try {
      await window.kitroom.clearStandard();
      onClose(true);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/75 p-8 backdrop-blur-[1px]">
      <div className="flex max-h-full w-full max-w-3xl flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl">
        <header className="border-b border-neutral-800 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-100">{t("standard.title")}</h2>
          <p className="mt-1 text-xs text-neutral-400">{t(scope === "project" ? "standard.introProject" : "standard.intro")}</p>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm">
          {info === null && <p className="text-neutral-400">{t("standard.none")}</p>}
          {info && (
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-neutral-100">{info.name || t("bundle.unnamed")}</div>
                {info.description && <p className="mt-0.5 text-xs text-neutral-400">{info.description}</p>}
                <p className="mt-0.5 text-xs text-neutral-500">
                  {t("standard.setAt", { when: info.setAt ? new Date(info.setAt).toLocaleString(lang) : "?" })}
                  {info.source.kind === "git" && ` · ${t("standard.fromGit", { url: info.source.url })}`}
                </p>
              </div>
              <button className="btn shrink-0 py-0.5 text-xs" disabled={busy} onClick={stop}>
                {t("standard.stop")}
              </button>
            </div>
          )}
          {report && <Differences report={report} open={open} setOpen={setOpen} showSame={showSame} setShowSame={setShowSame} />}
          <p className="text-xs text-neutral-500">{t("standard.rules")}</p>
        </div>
        <footer className="flex items-center gap-2 border-t border-neutral-800 px-5 py-3">
          {error ? <span className="mr-auto text-xs text-red-400">{error}</span> : <span className="mr-auto" />}
          <button className="btn" disabled={busy || info === undefined} onClick={onChoose}>
            {t(info ? "standard.updateFile" : "standard.chooseFile")}
          </button>
          <button className="btn-primary" onClick={() => onClose(false)}>
            {t("action.close")}
          </button>
        </footer>
      </div>
    </div>
  );
}

/** Where this scope differs from its standard (#31). */
function Differences({
  report,
  open,
  setOpen,
  showSame,
  setShowSame,
}: {
  report: StandardReport;
  open: string | null;
  setOpen(k: string | null): void;
  showSame: boolean;
  setShowSame(v: boolean): void;
}) {
  const t = useT();
  const label = (i: { kind: string; id: string }) => (SINGLE.has(i.kind) ? t(`bundle.single.${i.kind as "rule"}`) : `${t(`bundle.kind.${i.kind as "agent"}`)} · ${i.id}`);
  const count = (s: StandardStatus) => report.items.filter((i) => i.status === s).length;
  const differing = report.items.filter((i) => i.status !== "same");
  const shown = (showSame ? report.items : differing).slice().sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const row = (i: StandardReportItem) => (
    <li key={key(i)} className="px-3 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate text-neutral-200">{label(i)}</span>
        <Badge className={STATUS_STYLE[i.status]}>{t(`standard.status.${i.status}`)}</Badge>
        {i.error && <span className="text-red-400">{t("bundle.itemError", { error: i.error })}</span>}
        {i.status !== "same" && !i.error && (
          <button className="ml-auto text-neutral-500 hover:text-neutral-200" onClick={() => setOpen(open === key(i) ? null : key(i))}>
            {open === key(i) ? t("preview.hideDiff") : t("standard.showDiff")}
          </button>
        )}
      </div>
      {open === key(i) && (
        <div className="mt-2">
          <DiffView before={i.mine} after={i.standard} />
        </div>
      )}
    </li>
  );
  return (
    <div className="space-y-2">
      <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("standard.compareTitle")}</h3>
      <p className="text-xs text-neutral-400">
        {differing.length === 0
          ? t("standard.allSame", { n: count("same") })
          : t("standard.summary", { changed: count("changed"), missing: count("missing"), partial: count("partial"), same: count("same") })}{" "}
        {report.own.length > 0 && t("standard.own", { n: report.own.length })}
      </p>
      {shown.length > 0 && <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">{shown.map(row)}</ul>}
      {count("same") > 0 && differing.length > 0 && (
        <button className="text-xs text-neutral-500 hover:text-neutral-200" onClick={() => setShowSame(!showSame)}>
          {t(showSame ? "standard.hideSame" : "standard.showSame", { n: count("same") })}
        </button>
      )}
      {report.own.length > 0 && <p className="text-xs text-neutral-500">{t("standard.ownList", { list: report.own.map(label).join(", ") })}</p>}
      <p className="text-xs text-neutral-500">{t("standard.diffHint")}</p>
    </div>
  );
}

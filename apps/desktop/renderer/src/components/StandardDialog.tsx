// The standard this scope follows (#30): a team's (or your own) bundle used as the
// base, with your settings on top. Adopting or updating goes through the bundle
// import; the tools change on the next "Preview & apply".
import { useCallback, useEffect, useState } from "react";
import type { StandardPushPlan, BundleChoices, BundleImportPlan, StandardInfo, StandardReport, StandardReportItem, StandardStatus, WriteScope } from "../../../shared/api";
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
  onOpened,
}: {
  scope: WriteScope;
  onClose(changed: boolean): void;
  /** Opens a bundle file to adopt as (or update) the standard. */
  onChoose(): void;
  /** A bundle fetched from git (#28), ready for the import dialog. */
  onOpened(opened: { id: string; plan: BundleImportPlan; choices: BundleChoices }): void;
}) {
  const t = useT();
  const lang = useLang();
  const [info, setInfo] = useState<StandardInfo | null | undefined>(undefined);
  const [report, setReport] = useState<StandardReport | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [showSame, setShowSame] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [git, setGit] = useState<{ url: string; path: string; ref: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);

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

  /** Runs the user's own git; nothing else leaves the computer. */
  async function fromGit() {
    if (!git) return;
    setBusy(true);
    setError(null);
    try {
      onOpened(await window.kitroom.openStandardFromGit(git));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  async function checkUpdate() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await window.kitroom.checkStandardUpdate();
      if ("upToDate" in r) {
        setNote(t("standard.upToDate"));
        setBusy(false);
      } else onOpened(r);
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
          {git && (
            <div className="space-y-2 rounded border border-neutral-800 p-3">
              <label className="block text-xs text-neutral-400">
                {t("standard.gitUrl")}
                <input className="input mt-1 w-full" value={git.url} placeholder="https://github.com/team/settings.git" onChange={(e) => setGit({ ...git, url: e.target.value })} />
              </label>
              <div className="flex gap-2">
                <label className="block flex-1 text-xs text-neutral-400">
                  {t("standard.gitPath")}
                  <input className="input mt-1 w-full" value={git.path} placeholder="kitroom-standard.json" onChange={(e) => setGit({ ...git, path: e.target.value })} />
                </label>
                <label className="block w-40 text-xs text-neutral-400">
                  {t("standard.gitRef")}
                  <input className="input mt-1 w-full" value={git.ref} placeholder="main" onChange={(e) => setGit({ ...git, ref: e.target.value })} />
                </label>
              </div>
              <p className="text-xs text-neutral-500">{t("standard.gitHint")}</p>
              <div className="flex justify-end gap-2">
                <button className="btn" disabled={busy} onClick={() => setGit(null)}>
                  {t("action.cancel")}
                </button>
                <button className="btn-primary" disabled={busy || !git.url.trim() || !git.path.trim()} onClick={fromGit}>
                  {t(busy ? "standard.gitFetching" : "standard.gitFetch")}
                </button>
              </div>
            </div>
          )}
          {note && <p className="text-xs text-emerald-400">{note}</p>}
          {report && <Differences report={report} open={open} setOpen={setOpen} showSame={showSame} setShowSame={setShowSame} />}
          {report && <Propose report={report} fromGit={info?.source.kind === "git"} onPushed={(text) => (setNote(text), void load())} />}
          <p className="text-xs text-neutral-500">{t("standard.rules")}</p>
        </div>
        <footer className="flex items-center gap-2 border-t border-neutral-800 px-5 py-3">
          {error ? <span className="mr-auto text-xs text-red-400">{error}</span> : <span className="mr-auto" />}
          {info?.source.kind === "git" && (
            <button className="btn" disabled={busy} onClick={checkUpdate}>
              {t(busy ? "standard.gitFetching" : "standard.checkUpdate")}
            </button>
          )}
          {!git && (
            <button
              className="btn"
              disabled={busy || info === undefined}
              onClick={() =>
                setGit(info?.source.kind === "git" ? { url: info.source.url, path: info.source.path, ref: info.source.ref ?? "" } : { url: "", path: "", ref: "" })
              }
            >
              {t("standard.fromGitButton")}
            </button>
          )}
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

/** Saves a new version of the standard with some of my items in it (#32), to propose through the team's own review. */
function Propose({ report, fromGit, onPushed }: { report: StandardReport; fromGit: boolean; onPushed(text: string): void }) {
  const t = useT();
  const label = (i: { kind: string; id: string }) => (SINGLE.has(i.kind) ? t(`bundle.single.${i.kind as "rule"}`) : `${t(`bundle.kind.${i.kind as "agent"}`)} · ${i.id}`);
  const options = [...report.items.filter((i) => i.status === "changed" && !i.error), ...report.own];
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [push, setPush] = useState<{ id: string; plan: StandardPushPlan } | null>(null);
  if (options.length === 0) return null;
  const picks = () => options.filter((i) => picked.has(key(i))).map((i) => ({ kind: i.kind, id: i.id }));

  async function preparePush() {
    setBusy(true);
    setNote(null);
    try {
      const r = await window.kitroom.planStandardPush(picks());
      if (r.plan.unchanged) setNote({ ok: true, text: t("standard.pushNothing") });
      else setPush(r);
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function sendPush() {
    if (!push) return;
    setBusy(true);
    setNote(null);
    try {
      const { commit } = await window.kitroom.pushStandard(push.id);
      setPush(null);
      setPicked(new Set());
      // This section may go away after the reload (nothing left to send): the dialog shows the note.
      onPushed(t("standard.pushed", { commit: commit.slice(0, 7) }));
    } catch (e) {
      // The plan is used up either way; the known git refusals get a translated message.
      setPush(null);
      const msg = errorText(e);
      setNote({
        ok: false,
        text: /newer version than the one you follow/.test(msg) ? t("standard.pushRejected") : /does not know your name and email/.test(msg) ? t("standard.pushNoIdentity") : msg,
      });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const path = await window.kitroom.proposeStandard(picks());
      if (path) setNote({ ok: true, text: t("standard.proposeSaved", { path }) });
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("standard.proposeTitle")}</h3>
      <p className="text-xs text-neutral-400">{t("standard.proposeIntro")}</p>
      <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
        {options.map((i) => (
          <li key={key(i)} className="px-3 py-1.5 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={picked.has(key(i))}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(key(i));
                  else next.delete(key(i));
                  setPicked(next);
                }}
              />
              <span className="min-w-0 truncate text-neutral-200">{label(i)}</span>
              <span className="text-neutral-500">{"status" in i ? t("standard.proposeReplace") : t("standard.proposeAdd")}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        {note && <span className={`min-w-0 flex-1 truncate text-xs ${note.ok ? "text-emerald-400" : "text-red-400"}`}>{note.text}</span>}
        <button className="btn ml-auto" disabled={busy || picked.size === 0} onClick={save}>
          {t("standard.proposeSave")}
        </button>
        {fromGit && (
          <button className="btn" disabled={busy || picked.size === 0} onClick={preparePush} title={t("standard.pushTip")}>
            {t("standard.push")}
          </button>
        )}
      </div>
      {push && (
        <div className="space-y-2 rounded border border-amber-800/60 p-3">
          <p className="text-xs text-amber-300">
            {t("standard.pushConfirm", { path: push.plan.path, url: push.plan.url, branch: push.plan.ref ?? t("standard.defaultBranch") })}
          </p>
          <DiffView before={push.plan.before} after={push.plan.after} />
          <div className="flex justify-end gap-2">
            <button className="btn" disabled={busy} onClick={() => setPush(null)}>
              {t("action.cancel")}
            </button>
            <button className="btn-primary" disabled={busy} onClick={sendPush}>
              {t(busy ? "standard.pushing" : "standard.pushSend")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

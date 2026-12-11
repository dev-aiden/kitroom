// The standard this scope follows (#30): a team's (or your own) bundle used as the
// base, with your settings on top. Adopting or updating goes through the bundle
// import; the tools change on the next "Preview & apply".
import { useCallback, useEffect, useState } from "react";
import type { StandardInfo, WriteScope } from "../../../shared/api";
import { errorText } from "../format";
import { useLang, useT } from "../i18n";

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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => setInfo(await window.kitroom.standardInfo()), []);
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

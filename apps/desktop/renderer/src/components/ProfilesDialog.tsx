// Profiles (#41): save Kitroom's lists of this scope under a name and switch in
// one step. Tools change on the next apply, with preview, backup and undo.
import { useCallback, useEffect, useState } from "react";
import type { ProfileSummary, WriteScope } from "../../../shared/api";
import { errorText } from "../format";
import { useLang, useT } from "../i18n";
import { Badge } from "./Badges";

export function ProfilesDialog({ scope, onClose }: { scope: WriteScope; onClose(switched: string | null): void }) {
  const t = useT();
  const lang = useLang();
  const [list, setList] = useState<ProfileSummary[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => setList(await window.kitroom.listProfiles()), []);
  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const summary = (p: ProfileSummary) =>
    [
      t("profiles.agents", { n: p.counts.agents }),
      t("profiles.skills", { n: p.counts.skills }),
      p.counts.rule && t("profiles.rule"),
      p.counts.mcp && t("profiles.mcp"),
      p.counts.claude && t("profiles.claude"),
    ]
      .filter(Boolean)
      .join(" · ");

  function switchTo(p: ProfileSummary) {
    if (!confirm(t("profiles.switchConfirm", { name: p.name }))) return;
    void run(async () => {
      await window.kitroom.switchProfile(p.id, t("profiles.previous"));
      onClose(p.name);
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/75 p-8 backdrop-blur-[1px]">
      <div className="flex max-h-full w-full max-w-2xl flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl">
        <header className="border-b border-neutral-800 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-100">{t("profiles.title")}</h2>
          <p className="mt-1 text-xs text-neutral-400">{t(scope === "project" ? "profiles.introProject" : "profiles.intro")}</p>
        </header>
        <div className="flex gap-2 border-b border-neutral-800 px-5 py-3">
          <input className="input flex-1" value={name} maxLength={60} placeholder={t("profiles.namePlaceholder")} onChange={(e) => setName(e.target.value)} />
          <button
            className="btn-primary shrink-0"
            disabled={busy || !name.trim()}
            onClick={() =>
              void run(async () => {
                await window.kitroom.saveProfile(name);
                setName("");
              })
            }
          >
            {t("profiles.saveCurrent")}
          </button>
        </div>
        <ul className="min-h-0 flex-1 divide-y divide-neutral-800 overflow-y-auto">
          {list && list.length === 0 && <li className="px-5 py-4 text-sm text-neutral-500">{t("profiles.empty")}</li>}
          {list?.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm text-neutral-100">{p.name}</span>
                  {p.active && <Badge className="border-emerald-800 text-emerald-300">{t("profiles.active")}</Badge>}
                  {p.activeEdited && <Badge className="border-amber-700 text-amber-400">{t("profiles.activeEdited")}</Badge>}
                </div>
                <div className="truncate text-xs text-neutral-500">
                  {summary(p)} · {new Date(p.savedAt).toLocaleString(lang)}
                </div>
              </div>
              {!p.auto && (p.active || p.activeEdited) && (
                <button className="btn py-0.5 text-xs" disabled={busy} onClick={() => void run(async () => void (await window.kitroom.saveProfile(p.name, p.id)))}>
                  {t("profiles.update")}
                </button>
              )}
              {!p.active && (
                <button className="btn py-0.5 text-xs" disabled={busy} onClick={() => switchTo(p)}>
                  {t(p.auto ? "profiles.switchBack" : "profiles.switch")}
                </button>
              )}
              <button
                className="py-0.5 text-xs text-neutral-500 hover:text-red-400"
                disabled={busy}
                onClick={() => confirm(t("profiles.deleteConfirm", { name: p.name })) && void run(() => window.kitroom.deleteProfile(p.id))}
              >
                {t("action.delete")}
              </button>
            </li>
          ))}
        </ul>
        <footer className="flex items-center gap-3 border-t border-neutral-800 px-5 py-3">
          {error ? <span className="flex-1 text-xs text-red-400">{error}</span> : <span className="flex-1 text-xs text-neutral-500">{t("profiles.footer")}</span>}
          <button className="btn-primary" onClick={() => onClose(null)}>
            {t("action.close")}
          </button>
        </footer>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import type { ManagedCodexSettings } from "@kitroom/model";
import { useApplyFlow } from "../apply-flow";
import { Field } from "../components/Form";
import { errorText } from "../format";
import { useT } from "../i18n";

/** Codex config.toml values Kitroom manages: for now only the default model. */
export function CodexSettingsView({ shortPath }: { shortPath(path: string): string }) {
  const t = useT();
  const flow = useApplyFlow(shortPath);
  const [saved, setSaved] = useState<ManagedCodexSettings | null | undefined>(undefined);
  const [model, setModel] = useState("");

  const show = (s: ManagedCodexSettings | null) => {
    setSaved(s);
    setModel(s?.model ?? "");
  };
  const load = useCallback(async () => show(await window.kitroom.getCodexGeneral()), []);

  useEffect(() => {
    load().catch((e) => flow.setError(errorText(e)));
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = saved !== undefined && saved !== null && model.trim() !== (saved.model ?? "");

  async function startManaging() {
    flow.setError(null);
    try {
      show(await window.kitroom.importCodexGeneral());
      flow.setNotice({ text: t("codexGeneral.imported") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function save() {
    flow.setError(null);
    try {
      show(await window.kitroom.saveCodexGeneral({ model: model.trim() || undefined }));
      flow.setNotice({ text: t("codexGeneral.saved") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function stop() {
    if (!confirm(t("codexGeneral.unmanageConfirm"))) return;
    await window.kitroom.unmanageCodexGeneral();
    await load();
  }

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-[300px] shrink-0 flex-col border-r border-neutral-800">
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-xs leading-relaxed text-neutral-400">
          <p>{t("codexGeneral.intro")}</p>
        </div>
        {flow.historyList}
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-neutral-800 px-5 py-2.5">
          <h2 className="text-sm font-medium text-neutral-100">{t("codexGeneral.title")}</h2>
          <div className="ml-auto">{flow.previewButton(dirty, dirty ? t("agents.saveFirst") : undefined)}</div>
        </div>
        {flow.banners}
        {saved === null && (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
            <p className="text-neutral-400">{t("codexGeneral.notManaged")}</p>
            <button className="btn-primary" onClick={startManaging}>
              {t("general.import")}
            </button>
          </div>
        )}
        {saved && (
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
            <div className="grid grid-cols-2 gap-4">
              <Field label={t("codexGeneral.model")} hint={t("codexGeneral.modelHint")}>
                <input className="input font-mono" value={model} onChange={(e) => setModel(e.target.value)} placeholder={t("general.default")} />
              </Field>
            </div>
            <p className="text-xs text-neutral-500">{t("codexGeneral.keeps")}</p>
            <div className="flex gap-2">
              <button className="btn-primary" onClick={save} disabled={!dirty}>
                {t("agents.save")}
              </button>
              <button className="btn" onClick={stop}>
                {t("rules.unmanage")}
              </button>
              {dirty && <span className="self-center text-xs text-amber-400">{t("agents.unsaved")}</span>}
            </div>
          </div>
        )}
      </section>

      {flow.dialog}
    </div>
  );
}

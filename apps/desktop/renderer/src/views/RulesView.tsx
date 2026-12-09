import { useCallback, useEffect, useState } from "react";
import type { ManagedRule } from "@kitroom/model";
import { useApplyFlow } from "../apply-flow";
import type { GalleryTemplate } from "@kitroom/model/gallery";
import { LossHint, useCodexLoss } from "../components/CodexLoss";
import { ConflictBar, useImportConflicts } from "../components/ImportConflicts";
import { Field, TargetPicker, TOOL_LABEL } from "../components/Form";
import { TemplatePicker } from "../components/TemplatePicker";
import { errorText } from "../format";
import { useLang, useT } from "../i18n";

/** The global top-level instructions (CLAUDE.md / AGENTS.md). */
export function RulesView({ shortPath }: { shortPath(path: string): string }) {
  const t = useT();
  const flow = useApplyFlow(shortPath, () => void reloadConflicts());
  const [rule, setRule] = useState<ManagedRule | null | undefined>(undefined);
  const [draft, setDraft] = useState<ManagedRule | null>(null);
  const [picking, setPicking] = useState(false);
  const lang = useLang();

  const [loss, reloadLoss] = useCodexLoss();
  const [conflicts, reloadConflicts] = useImportConflicts(["rule"]);

  const load = useCallback(async () => {
    const r = await window.kitroom.getRule();
    setRule(r);
    setDraft(r);
    await reloadLoss();
    await reloadConflicts();
  }, [reloadLoss, reloadConflicts]);

  useEffect(() => {
    load().catch((e) => flow.setError(errorText(e)));
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = JSON.stringify(draft) !== JSON.stringify(rule);

  async function startManaging() {
    try {
      const r = await window.kitroom.importRule();
      await load();
      flow.setNotice({
        text: [r.from ? t("rules.imported", { tool: TOOL_LABEL[r.from] }) : t("rules.importedEmpty"), r.differs ? t("rules.differs") : ""]
          .filter(Boolean)
          .join(" "),
      });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  /** Appends a template section to the end of the (unsaved) rules. Never replaces text. */
  function appendSection(tpl: GalleryTemplate) {
    if (tpl.kind !== "rule" || !draft) return;
    setPicking(false);
    const title = tpl.title[lang];
    const section = tpl.body.trim();
    if (draft.body.includes(section)) {
      flow.setNotice({ text: t("gallery.already", { title }) });
      return;
    }
    const base = draft.body.trimEnd();
    setDraft({ ...draft, body: `${base}${base ? "\n\n" : ""}${section}\n` });
    flow.setNotice({ text: t("gallery.appended", { title }) });
  }

  async function save() {
    if (!draft) return;
    try {
      const saved = await window.kitroom.saveRule(draft);
      setRule(saved);
      setDraft(saved);
      flow.setNotice({ text: t("rules.saved") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function stop() {
    if (!confirm(t("rules.unmanageConfirm"))) return;
    await window.kitroom.unmanageRule();
    await load();
  }

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-[300px] shrink-0 flex-col border-r border-neutral-800">
        <p className="flex-1 px-4 py-4 text-xs leading-relaxed text-neutral-400">{t("rules.intro")}</p>
        {flow.historyList}
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-neutral-800 px-5 py-2.5">
          <h2 className="text-sm font-medium text-neutral-100">{t("rules.title")}</h2>
          <div className="ml-auto">{flow.previewButton(dirty, dirty ? t("agents.saveFirst") : undefined)}</div>
        </div>
        {flow.banners}
        <ConflictBar list={conflicts} onChanged={load} />

        {rule === undefined ? null : rule === null || !draft ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
            <p className="text-neutral-400">{t("rules.notManaged")}</p>
            <button className="btn-primary" onClick={startManaging}>
              {t("rules.import")}
            </button>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
            <Field label={t("agents.applyTo")}>
              <TargetPicker value={draft.targets} onChange={(targets) => setDraft({ ...draft, targets })} />
              {draft.targets.includes("codex") && <LossHint fields={loss["rule:AGENTS.md"]} />}
            </Field>
            <Field label={t("rules.body")}>
              <textarea
                className="input min-h-[360px] font-mono text-xs leading-relaxed"
                value={draft.body}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              />
            </Field>
            <div className="flex gap-2">
              <button className="btn-primary" onClick={save} disabled={!dirty}>
                {t("agents.save")}
              </button>
              <button className="btn" onClick={() => setPicking(true)}>
                {t("gallery.addSection")}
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
      {picking && <TemplatePicker kind="rule" onPick={appendSection} onClose={() => setPicking(false)} />}
    </div>
  );
}

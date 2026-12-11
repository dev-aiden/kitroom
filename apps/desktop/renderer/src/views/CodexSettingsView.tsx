import { useCallback, useEffect, useState } from "react";
import { CODEX_RULE_DECISIONS, type CodexExecRule, type CodexRuleDecision, type ManagedCodexSettings } from "@kitroom/model";
import { useApplyFlow } from "../apply-flow";
import { Field } from "../components/Form";
import { errorText } from "../format";
import { useT } from "../i18n";
import { HooksPanel, NotManaged } from "./ClaudeSettingsView";

type Flow = ReturnType<typeof useApplyFlow>;
type Section = "codexGeneral" | "codexRules" | "codexHooks";
const SECTIONS: readonly Section[] = ["codexGeneral", "codexRules", "codexHooks"];

/** Codex settings Kitroom manages: the default model, exec policy rules and hooks. */
export function CodexSettingsView({ shortPath }: { shortPath(path: string): string }) {
  const t = useT();
  const flow = useApplyFlow(shortPath);
  const [section, setSection] = useState<Section>("codexGeneral");
  const [dirty, setDirty] = useState<Record<Section, boolean>>({ codexGeneral: false, codexRules: false, codexHooks: false });
  const anyDirty = Object.values(dirty).some(Boolean);
  const onDirty = useCallback((s: Section, d: boolean) => setDirty((x) => (x[s] === d ? x : { ...x, [s]: d })), []);

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-[300px] shrink-0 flex-col border-r border-neutral-800">
        <nav className="flex flex-col gap-0.5 border-b border-neutral-800 p-2">
          {SECTIONS.map((s) => (
            <button
              key={s}
              onClick={() => setSection(s)}
              className={`rounded px-3 py-1.5 text-left text-[13px] ${section === s ? "bg-neutral-800 text-neutral-100" : "text-neutral-400 hover:bg-neutral-900"}`}
            >
              {t(`${s}.title`)}
              {dirty[s] && <span className="ml-2 text-xs text-amber-400">•</span>}
            </button>
          ))}
        </nav>
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-xs leading-relaxed text-neutral-400">
          <p>{t(`${section}.intro`)}</p>
        </div>
        {flow.historyList}
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-neutral-800 px-5 py-2.5">
          <h2 className="text-sm font-medium text-neutral-100">{t(`${section}.title`)}</h2>
          <div className="ml-auto">{flow.previewButton(anyDirty, anyDirty ? t("agents.saveFirst") : undefined)}</div>
        </div>
        {flow.banners}
        <div className={section === "codexGeneral" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <GeneralPanel flow={flow} onDirty={(d) => onDirty("codexGeneral", d)} />
        </div>
        <div className={section === "codexRules" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <RulesPanel flow={flow} onDirty={(d) => onDirty("codexRules", d)} />
        </div>
        <div className={section === "codexHooks" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <HooksPanel flow={flow} tool="codex" onDirty={(d) => onDirty("codexHooks", d)} />
        </div>
      </section>

      {flow.dialog}
    </div>
  );
}

// ---------------------------------------------------------------------------
// default model

function GeneralPanel({ flow, onDirty }: { flow: Flow; onDirty(dirty: boolean): void }) {
  const t = useT();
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
  useEffect(() => onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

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

  if (saved === undefined) return null;
  if (saved === null) return <NotManaged text={t("codexGeneral.notManaged")} button={t("general.import")} onStart={startManaging} />;
  return (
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
  );
}

// ---------------------------------------------------------------------------
// exec policy rules

/** A rule as edited: the command as one line of words. */
interface RuleRow {
  command: string;
  decision: CodexRuleDecision;
  justification: string;
}

const words = (command: string) => command.trim().split(/\s+/).filter(Boolean);
const toRows = (rules: CodexExecRule[]): RuleRow[] => rules.map((r) => ({ command: r.pattern.join(" "), decision: r.decision, justification: r.justification ?? "" }));
const toRules = (rows: RuleRow[]): CodexExecRule[] =>
  rows.map((r) => ({ pattern: words(r.command), decision: r.decision, ...(r.justification.trim() ? { justification: r.justification.trim() } : {}) }));

function RulesPanel({ flow, onDirty }: { flow: Flow; onDirty(dirty: boolean): void }) {
  const t = useT();
  const [saved, setSaved] = useState<RuleRow[] | null | undefined>(undefined);
  const [rows, setRows] = useState<RuleRow[]>([]);

  const show = (rules: CodexExecRule[] | null) => {
    const r = rules === null ? null : toRows(rules);
    setSaved(r);
    setRows(r ?? []);
  };
  const load = useCallback(async () => show(await window.kitroom.getCodexRules()), []);

  useEffect(() => {
    load().catch((e) => flow.setError(errorText(e)));
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = saved !== undefined && saved !== null && JSON.stringify(rows) !== JSON.stringify(saved);
  useEffect(() => onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  async function startManaging() {
    flow.setError(null);
    try {
      show(await window.kitroom.startCodexRules());
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function save() {
    flow.setError(null);
    try {
      show(await window.kitroom.saveCodexRules(toRules(rows)));
      flow.setNotice({ text: t("codexRules.saved") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function stop() {
    if (!confirm(t("codexRules.unmanageConfirm"))) return;
    await window.kitroom.unmanageCodexRules();
    await load();
  }

  /** Adds Codex rules for Claude Code's Bash prefix rules not listed yet (saved with Save). */
  async function fromClaude() {
    flow.setError(null);
    try {
      const r = await window.kitroom.codexRulesFromClaude();
      const have = new Set(rows.map((x) => words(x.command).join(" ")));
      const extra = toRows(r.rules).filter((x) => !have.has(x.command) && (have.add(x.command), true));
      setRows([...rows, ...extra]);
      flow.setNotice({
        text: t("codexRules.fromClaudeDone", { n: extra.length }) + (r.skipped.length ? ` ${t("codexRules.fromClaudeSkipped", { entries: r.skipped.join(", ") })}` : ""),
      });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  const set = (i: number, row: RuleRow | null) => setRows(rows.flatMap((x, j) => (j !== i ? [x] : row ? [row] : [])));

  if (saved === undefined) return null;
  if (saved === null) return <NotManaged text={t("codexRules.notManaged")} button={t("codexRules.start")} onStart={startManaging} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
      <p className="rounded border border-amber-900 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">{t("codexRules.warning")}</p>
      {rows.length === 0 && <p className="text-xs text-neutral-500">{t("codexRules.empty")}</p>}
      {rows.length > 0 && (
        <div className="space-y-2">
          <div className="flex gap-2 text-xs text-neutral-500">
            <span className="flex-1">{t("codexRules.command")}</span>
            <span className="w-32">{t("codexRules.decision")}</span>
            <span className="w-64">{t("codexRules.justification")}</span>
            <span className="w-4" />
          </div>
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <input className="input flex-1 font-mono text-xs" value={r.command} onChange={(e) => set(i, { ...r, command: e.target.value })} placeholder="git push" />
              <select className="input w-32 text-xs" value={r.decision} onChange={(e) => set(i, { ...r, decision: e.target.value as CodexRuleDecision })}>
                {CODEX_RULE_DECISIONS.map((d) => (
                  <option key={d} value={d}>
                    {t(`codexRules.decision.${d}`)}
                  </option>
                ))}
              </select>
              <input
                className="input w-64 text-xs"
                value={r.justification}
                onChange={(e) => set(i, { ...r, justification: e.target.value })}
                placeholder={t("codexRules.justificationHint")}
              />
              <button className="w-4 text-xs text-neutral-500 hover:text-neutral-200" title={t("action.delete")} onClick={() => set(i, null)}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-neutral-500">{t("codexRules.syntax")}</p>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={save} disabled={!dirty}>
          {t("agents.save")}
        </button>
        <button className="btn" onClick={() => setRows([...rows, { command: "", decision: "prompt", justification: "" }])}>
          {t("codexRules.add")}
        </button>
        <button className="btn" onClick={fromClaude}>
          {t("codexRules.fromClaude")}
        </button>
        <button className="btn" onClick={stop}>
          {t("rules.unmanage")}
        </button>
        {dirty && <span className="self-center text-xs text-amber-400">{t("agents.unsaved")}</span>}
      </div>
    </div>
  );
}

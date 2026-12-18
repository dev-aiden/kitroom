import { useCallback, useEffect, useState } from "react";
import {
  permissionConflicts,
  type PermissionConflict,
  CLAUDE_BUILTIN_OUTPUT_STYLES,
  CLAUDE_EFFORT_LEVELS,
  CLAUDE_HOOK_EVENTS,
  CODEX_HOOK_EVENTS,
  CLAUDE_KEYBINDING_ACTIONS,
  CLAUDE_KEYBINDING_CONTEXTS,
  keystrokeProblem,
  normalizeKeystroke,
  type ClaudeKeybinding,
  type ManagedKeybindings,
  CLAUDE_PERMISSION_MODES,
  MASK,
  SUBAGENT_MODEL_ENV,
  PERMISSION_ACTIONS,
  USER_ONLY_PERMISSION_MODES,
  type ClaudeHookGroup,
  type ClaudeStatusLine,
  type ManagedClaudeSettings,
  type ManagedHooks,
  type ManagedOutputStyle,
  type ManagedPermissions,
  type PermissionAction,
} from "@kitroom/model";
import type { ClaudeLocalState, WriteScope } from "../../../shared/api";
import { Field } from "../components/Form";
import type { GalleryTemplate } from "@kitroom/model/gallery";
import { useApplyFlow } from "../apply-flow";
import { TemplatePicker } from "../components/TemplatePicker";
import { PluginsPanel } from "../components/PluginsPanel";
import { errorText } from "../format";
import { useLang, useT } from "../i18n";

type Flow = ReturnType<typeof useApplyFlow>;
type Section = "general" | "permissions" | "hooks" | "outputStyles" | "keybindings" | "localOff" | "plugins";
const SECTIONS: readonly Section[] = ["general", "permissions", "hooks", "outputStyles", "keybindings", "localOff", "plugins"];

/** Claude Code settings.json: general settings, permissions and hooks. */
export function ClaudeSettingsView({ scope, shortPath }: { scope: WriteScope; shortPath(path: string): string }) {
  const t = useT();
  const flow = useApplyFlow(shortPath);
  const [section, setSection] = useState<Section>("general");
  const [dirty, setDirty] = useState<Record<Section, boolean>>({ general: false, permissions: false, hooks: false, outputStyles: false, keybindings: false, localOff: false, plugins: false });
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
          <p>{t("claudeSettings.intro")}</p>
          <p>{t(`${section}.intro`)}</p>
          {section !== "general" && <p className="text-neutral-500">{t(`${section}.claudeOnly`)}</p>}
        </div>
        {flow.historyList}
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-neutral-800 px-5 py-2.5">
          <h2 className="text-sm font-medium text-neutral-100">{t(`${section}.title`)}</h2>
          <div className="ml-auto">{flow.previewButton(anyDirty, anyDirty ? t("agents.saveFirst") : undefined)}</div>
        </div>
        {flow.banners}
        <div className={section === "general" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <GeneralPanel flow={flow} scope={scope} active={section === "general"} onDirty={(d) => onDirty("general", d)} />
        </div>
        <div className={section === "permissions" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <PermissionsPanel flow={flow} onDirty={(d) => onDirty("permissions", d)} />
        </div>
        <div className={section === "hooks" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <HooksPanel flow={flow} onDirty={(d) => onDirty("hooks", d)} />
        </div>
        <div className={section === "outputStyles" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <OutputStylesPanel flow={flow} active={section === "outputStyles"} onDirty={(d) => onDirty("outputStyles", d)} />
        </div>
        <div className={section === "keybindings" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <KeybindingsPanel flow={flow} scope={scope} active={section === "keybindings"} onDirty={(d) => onDirty("keybindings", d)} />
        </div>
        <div className={section === "localOff" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <LocalOffPanel key={scope} flow={flow} scope={scope} active={section === "localOff"} onDirty={(d) => onDirty("localOff", d)} />
        </div>
        <div className={section === "plugins" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <PluginsPanel key={scope} active={section === "plugins"} />
        </div>
      </section>

      {flow.dialog}
    </div>
  );
}

export function NotManaged({ text, button, onStart }: { text: string; button: string; onStart(): void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
      <p className="text-neutral-400">{text}</p>
      <button className="btn-primary" onClick={onStart}>
        {button}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// general

const MODEL_SUGGESTIONS = ["sonnet", "opus", "haiku", "opusplan"];

function GeneralPanel({ flow, scope, active, onDirty }: { flow: Flow; scope: WriteScope; active: boolean; onDirty(dirty: boolean): void }) {
  const t = useT();
  const lang = useLang();
  // Style names for the output style suggestions (refreshed when the panel is shown).
  const [styleNames, setStyleNames] = useState<string[]>([]);
  useEffect(() => {
    if (!active) return;
    window.kitroom
      .getOutputStyles()
      .then((list) => setStyleNames((list ?? []).map((x) => x.name?.trim() || x.id)))
      .catch(() => setStyleNames([]));
  }, [active]);
  const [saved, setSaved] = useState<ManagedClaudeSettings | null | undefined>(undefined);
  const [draft, setDraft] = useState<ManagedClaudeSettings | null>(null);
  const [envRows, setEnvRows] = useState<[string, string][]>([]);
  const [savedRows, setSavedRows] = useState<[string, string][]>([]);
  /** env CLAUDE_CODE_SUBAGENT_MODEL, edited in its own field (#17). */
  const [subagent, setSubagent] = useState("");
  const [savedSubagent, setSavedSubagent] = useState("");
  const [dir, setDir] = useState("");
  const [picking, setPicking] = useState(false);

  const show = (s: ManagedClaudeSettings | null) => {
    setSaved(s);
    setDraft(s);
    const rows = Object.entries(s?.env ?? {}).filter(([k]) => k !== SUBAGENT_MODEL_ENV);
    setEnvRows(rows);
    setSavedRows(rows);
    setSubagent(s?.env?.[SUBAGENT_MODEL_ENV] ?? "");
    setSavedSubagent(s?.env?.[SUBAGENT_MODEL_ENV] ?? "");
  };
  const load = useCallback(async () => show(await window.kitroom.getClaudeGeneral()), []);

  useEffect(() => {
    load().catch((e) => flow.setError(errorText(e)));
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || JSON.stringify(envRows) !== JSON.stringify(savedRows) || subagent !== savedSubagent;
  useEffect(() => onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  async function startManaging() {
    flow.setError(null);
    try {
      show(await window.kitroom.importClaudeGeneral());
      flow.setNotice({ text: t("general.imported") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function save() {
    if (!draft) return;
    flow.setError(null);
    try {
      const env = Object.fromEntries(envRows.filter(([k]) => k.trim() && k.trim() !== SUBAGENT_MODEL_ENV).map(([k, v]) => [k.trim(), v]));
      if (subagent.trim()) env[SUBAGENT_MODEL_ENV] = subagent.trim();
      show(await window.kitroom.saveClaudeGeneral({ ...draft, env }));
      flow.setNotice({ text: t("general.saved") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function stop() {
    if (!confirm(t("general.unmanageConfirm"))) return;
    await window.kitroom.unmanageClaudeGeneral();
    await load();
  }

  if (saved === undefined) return null;
  if (saved === null || !draft) return <NotManaged text={t("general.notManaged")} button={t("general.import")} onStart={startManaging} />;
  const set = <K extends keyof ManagedClaudeSettings>(k: K, v: ManagedClaudeSettings[K]) => setDraft({ ...draft, [k]: v });
  const dirs = draft.additionalDirectories ?? [];
  const risky = draft.defaultMode === "bypassPermissions" || draft.defaultMode === "dontAsk";
  const status = draft.statusLine;
  const setStatus = (patch: Partial<ClaudeStatusLine>) => {
    const next = { ...(status ?? { command: "" }), ...patch };
    for (const k of Object.keys(next) as (keyof ClaudeStatusLine)[]) if (next[k] === undefined) delete next[k];
    set("statusLine", next.command === "" && Object.keys(next).length === 1 ? undefined : next);
  };
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
      <div className="grid grid-cols-2 gap-4">
        <Field label={t("general.model")} hint={t("general.modelHint")}>
          <input className="input font-mono" list="kitroom-models" value={draft.model ?? ""} onChange={(e) => set("model", e.target.value || undefined)} placeholder={t("general.default")} />
          <datalist id="kitroom-models">
            {MODEL_SUGGESTIONS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
        <Field label={t("general.effort")} hint={t("general.effortHint")}>
          <select className="input" value={draft.effortLevel ?? ""} onChange={(e) => set("effortLevel", (e.target.value || undefined) as ManagedClaudeSettings["effortLevel"])}>
            <option value="">{t("general.default")}</option>
            {CLAUDE_EFFORT_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Field label={t("general.subagentModel")} hint={t("general.subagentModelHint")}>
          <input className="input font-mono" list="kitroom-models" value={subagent} onChange={(e) => setSubagent(e.target.value)} placeholder={t("general.default")} />
        </Field>
      </div>

      <Field label={t("general.outputStyle")} hint={t("general.outputStyleHint")}>
        <input
          className="input font-mono"
          list="kitroom-output-styles"
          value={draft.outputStyle ?? ""}
          onChange={(e) => set("outputStyle", e.target.value || undefined)}
          placeholder={t("general.default")}
        />
        <datalist id="kitroom-output-styles">
          {[...new Set([...CLAUDE_BUILTIN_OUTPUT_STYLES, ...styleNames])].map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </Field>

      <Field label={t("general.mode")} hint={t("general.modeHint")}>
        <select className="input" value={draft.defaultMode ?? ""} onChange={(e) => set("defaultMode", (e.target.value || undefined) as ManagedClaudeSettings["defaultMode"])}>
          <option value="">{t("general.default")}</option>
          {CLAUDE_PERMISSION_MODES.map((m) => (
            <option key={m} value={m} disabled={scope === "project" && USER_ONLY_PERMISSION_MODES.includes(m)}>
              {m} — {t(`general.mode.${m}`)}
            </option>
          ))}
        </select>
        {risky && <p className="mt-1 text-xs text-amber-300">{t("general.modeRisky")}</p>}
        {scope === "project" && <p className="mt-1 text-xs text-neutral-500">{t("general.modeProject")}</p>}
      </Field>

      <Field label={t("general.dirs")} hint={t("general.dirsHint")}>
        <ul className="space-y-1">
          {dirs.map((d) => (
            <li key={d} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 break-all font-mono text-xs text-neutral-200">{d}</span>
              <button className="text-xs text-neutral-500 hover:text-neutral-200" title={t("action.delete")} onClick={() => set("additionalDirectories", dirs.filter((x) => x !== d))}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <form
          className="mt-1 flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const v = dir.trim();
            if (v && !dirs.includes(v)) set("additionalDirectories", [...dirs, v]);
            setDir("");
          }}
        >
          <input className="input flex-1 font-mono text-xs" value={dir} onChange={(e) => setDir(e.target.value)} placeholder="../docs" />
          <button type="submit" className="btn" disabled={!dir.trim()}>
            {t("permissions.add")}
          </button>
        </form>
      </Field>

      <Field label={t("general.env")} hint={t(scope === "project" ? "general.envHintProject" : "general.envHint")}>
        <div className="space-y-1">
          {envRows.map(([k, v], i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                className="input w-56 font-mono text-xs"
                value={k}
                onChange={(e) => setEnvRows(envRows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))}
                placeholder="NAME"
              />
              <input
                className="input flex-1 font-mono text-xs"
                value={v}
                onFocus={() => v === MASK && setEnvRows(envRows.map((r, j) => (j === i ? [r[0], ""] : r)))}
                onBlur={() => {
                  const orig = savedRows.find(([n]) => n === k);
                  if (v === "" && orig?.[1] === MASK) setEnvRows(envRows.map((r, j) => (j === i ? [r[0], MASK] : r)));
                }}
                onChange={(e) => setEnvRows(envRows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))}
                placeholder={t("general.envValue")}
              />
              <button className="text-xs text-neutral-500 hover:text-neutral-200" title={t("action.delete")} onClick={() => setEnvRows(envRows.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
          ))}
          <button className="text-xs text-sky-400 hover:text-sky-300" onClick={() => setEnvRows([...envRows, ["", ""]])}>
            + {t("general.envAdd")}
          </button>
        </div>
      </Field>

      <Field label={t("general.statusLine")} hint={t(scope === "project" ? "general.statusLineHintProject" : "general.statusLineHint")}>
        <textarea
          className="input h-20 font-mono text-xs"
          value={status?.command ?? ""}
          onChange={(e) => setStatus({ command: e.target.value })}
          placeholder="~/.claude/statusline.sh"
          spellCheck={false}
        />
        <div className="mt-1 flex items-center gap-3 text-xs text-neutral-400">
          <label className="flex items-center gap-1.5">
            {t("general.statusPadding")}
            <input
              type="number"
              min={0}
              step={1}
              className="input w-16 text-xs"
              value={status?.padding ?? ""}
              onChange={(e) => setStatus({ padding: num(e.target.value) })}
              disabled={!status?.command}
            />
          </label>
          <label className="flex items-center gap-1.5">
            {t("general.statusRefresh")}
            <input
              type="number"
              min={1}
              className="input w-16 text-xs"
              value={status?.refreshInterval ?? ""}
              onChange={(e) => setStatus({ refreshInterval: num(e.target.value) })}
              placeholder="—"
              disabled={!status?.command}
            />
          </label>
          <button className="ml-auto text-sky-400 hover:text-sky-300" onClick={() => setPicking(true)}>
            {t("general.statusTemplate")}
          </button>
        </div>
      </Field>

      <p className="text-xs text-neutral-500">{t("general.notManagedKeys")}</p>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={save} disabled={!dirty}>
          {t("agents.save")}
        </button>
        <button className="btn" onClick={stop}>
          {t("rules.unmanage")}
        </button>
        {dirty && <span className="self-center text-xs text-amber-400">{t("agents.unsaved")}</span>}
      </div>
      {picking && (
        <TemplatePicker
          kind="statusline"
          onPick={(tpl) => {
            set("statusLine", { ...tpl.statusLine, ...(status?.hideVimModeIndicator !== undefined ? { hideVimModeIndicator: status.hideVimModeIndicator } : {}) });
            setPicking(false);
            flow.setNotice({ text: t("general.statusTemplateUsed", { title: tpl.title[lang] }) });
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// permissions

const ACTION_STYLE: Record<PermissionAction, string> = {
  allow: "text-emerald-300",
  ask: "text-amber-300",
  deny: "text-rose-300",
};

function PermissionsPanel({ flow, onDirty }: { flow: Flow; onDirty(dirty: boolean): void }) {
  const t = useT();
  const lang = useLang();
  const [saved, setSaved] = useState<ManagedPermissions | null | undefined>(undefined);
  const [draft, setDraft] = useState<ManagedPermissions | null>(null);
  const [picking, setPicking] = useState(false);

  const load = useCallback(async () => {
    const p = await window.kitroom.getPermissions();
    setSaved(p);
    setDraft(p);
  }, []);

  useEffect(() => {
    load().catch((e) => flow.setError(errorText(e)));
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useEffect(() => onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  async function startManaging() {
    flow.setError(null);
    try {
      const r = await window.kitroom.importPermissions();
      await load();
      const reasons = r.skipped.map((s) => `${s.entry} (${t(`permissions.reason.${s.reason}`)})`).join(", ");
      flow.setNotice({
        text: [r.added ? t("permissions.imported", { n: r.added }) : t("permissions.importedEmpty"), r.skipped.length ? t("permissions.skipped", { list: reasons }) : ""]
          .filter(Boolean)
          .join(" "),
      });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function save() {
    if (!draft) return;
    flow.setError(null);
    try {
      const p = await window.kitroom.savePermissions(draft);
      setSaved(p);
      setDraft(p);
      flow.setNotice({ text: t("permissions.saved") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function stop() {
    if (!confirm(t("permissions.unmanageConfirm"))) return;
    await window.kitroom.unmanagePermissions();
    await load();
  }

  /** Adds a template's rules to the (unsaved) lists. Rules already in a list stay where they are. */
  function addTemplate(tpl: GalleryTemplate) {
    if (tpl.kind !== "permissions" || !draft) return;
    setPicking(false);
    const next: ManagedPermissions = { allow: [...draft.allow], ask: [...draft.ask], deny: [...draft.deny] };
    const elsewhere: string[] = [];
    let added = 0;
    for (const a of PERMISSION_ACTIONS) {
      for (const e of tpl.permissions[a]) {
        const at = PERMISSION_ACTIONS.find((x) => next[x].includes(e));
        if (at === a) continue;
        if (at) elsewhere.push(e);
        else {
          next[a].push(e);
          added++;
        }
      }
    }
    setDraft(next);
    const title = tpl.title[lang];
    flow.setNotice({
      text: [added ? t("permissions.templateAdded", { title, n: added }) : t("gallery.already", { title }), elsewhere.length ? t("permissions.templateElsewhere", { list: elsewhere.join(", ") }) : ""]
        .filter(Boolean)
        .join(" "),
    });
  }

  if (saved === undefined) return null;
  if (saved === null || !draft) return <NotManaged text={t("permissions.notManaged")} button={t("permissions.import")} onStart={startManaging} />;
  const conflicts = permissionConflicts(draft);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
      <div className="grid grid-cols-3 gap-4">
        {PERMISSION_ACTIONS.map((a) => (
          <RuleList
            key={a}
            action={a}
            rules={draft[a]}
            conflicts={conflicts.filter((c) => c.action === a)}
            onChange={(rules) => setDraft({ ...draft, [a]: rules })}
          />
        ))}
      </div>
      {conflicts.length > 0 && <p className="text-xs text-amber-400">{t("permissions.conflicts", { n: conflicts.length })}</p>}
      <p className="text-xs text-neutral-500">{t("permissions.syntax")}</p>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={save} disabled={!dirty}>
          {t("agents.save")}
        </button>
        <button className="btn" onClick={() => setPicking(true)}>
          {t("permissions.addTemplate")}
        </button>
        <button className="btn" onClick={stop}>
          {t("rules.unmanage")}
        </button>
        {dirty && <span className="self-center text-xs text-amber-400">{t("agents.unsaved")}</span>}
      </div>
      {picking && <TemplatePicker kind="permissions" onPick={addTemplate} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** One of allow / ask / deny: entries with remove buttons and an input to add one. */
function RuleList({
  action,
  rules,
  conflicts,
  onChange,
}: {
  action: PermissionAction;
  rules: string[];
  conflicts: PermissionConflict[];
  onChange(rules: string[]): void;
}) {
  const t = useT();
  const [input, setInput] = useState("");

  function add() {
    const entry = input.trim();
    if (!entry) return;
    if (!rules.includes(entry)) onChange([...rules, entry]);
    setInput("");
  }

  return (
    <div className="flex min-w-0 flex-col rounded border border-neutral-800">
      <div className="border-b border-neutral-800 px-3 py-2">
        <span className={`text-xs font-medium ${ACTION_STYLE[action]}`}>{t(`permissions.${action}`)}</span>
        <span className="ml-2 text-xs text-neutral-600">{t(`permissions.${action}Hint`)}</span>
      </div>
      <ul className="min-h-[120px] flex-1 divide-y divide-neutral-900">
        {rules.length === 0 && <li className="px-3 py-2 text-xs text-neutral-600">{t("list.none")}</li>}
        {rules.map((r) => {
          const c = conflicts.find((x) => x.rule === r);
          return (
            <li key={r} className="flex items-center gap-2 px-3 py-1.5">
              <span className="min-w-0 flex-1">
                <span className={`block break-all font-mono text-xs ${c ? "text-neutral-500 line-through" : "text-neutral-200"}`}>{r}</span>
                {c && (
                  <span className="block text-[11px] text-amber-400">
                    {c.kind === "shadowed"
                      ? t("permissions.shadowed", { by: c.by.rule, action: t(`permissions.${c.by.action}`) })
                      : t("permissions.redundant", { by: c.by.rule })}
                  </span>
                )}
              </span>
              <button className="text-xs text-neutral-500 hover:text-neutral-200" title={t("action.delete")} onClick={() => onChange(rules.filter((x) => x !== r))}>
                ×
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className="flex gap-1 border-t border-neutral-800 p-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input className="input min-w-0 flex-1 font-mono text-xs" value={input} onChange={(e) => setInput(e.target.value)} placeholder={PLACEHOLDER[action]} />
        <button type="submit" className="btn" disabled={!input.trim()}>
          {t("permissions.add")}
        </button>
      </form>
    </div>
  );
}

const PLACEHOLDER: Record<PermissionAction, string> = {
  allow: "Bash(npm test:*)",
  ask: "Bash(git push:*)",
  deny: "Read(./.env)",
};

// ---------------------------------------------------------------------------
// hooks

/** Events that take a tool matcher; others run for every occurrence. */
const TOOL_EVENTS = new Set(["PreToolUse", "PostToolUse", "PermissionRequest", "PostToolUseFailure"]);

/** The hooks API of one tool: Claude Code's settings.json `hooks` or Codex's hooks.json. */
function hooksApi(tool: "claude" | "codex") {
  const k = window.kitroom;
  return tool === "claude"
    ? { get: k.getHooks, save: k.saveHooks, start: k.importHooks, stop: k.unmanageHooks, events: CLAUDE_HOOK_EVENTS }
    : { get: k.getCodexHooks, save: k.saveCodexHooks, start: k.importCodexHooks, stop: k.unmanageCodexHooks, events: CODEX_HOOK_EVENTS };
}

export function HooksPanel({ flow, onDirty, tool = "claude" }: { flow: Flow; onDirty(dirty: boolean): void; tool?: "claude" | "codex" }) {
  const t = useT();
  const lang = useLang();
  const api = hooksApi(tool);
  const [saved, setSaved] = useState<ManagedHooks | null | undefined>(undefined);
  const [draft, setDraft] = useState<ManagedHooks | null>(null);
  const [picking, setPicking] = useState(false);
  const [newEvent, setNewEvent] = useState(api.events[0]!);

  const load = useCallback(async () => {
    const h = await api.get();
    setSaved(h);
    setDraft(h);
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load().catch((e) => flow.setError(errorText(e)));
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useEffect(() => onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  async function startManaging() {
    flow.setError(null);
    try {
      const r = await api.start();
      await load();
      flow.setNotice({ text: r.hooks ? t("hooks.imported", { n: r.hooks, events: r.events }) : t("hooks.importedEmpty") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function save() {
    if (!draft) return;
    flow.setError(null);
    try {
      const h = await api.save(draft);
      setSaved(h);
      setDraft(h);
      flow.setNotice({ text: t("hooks.saved") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function stop() {
    if (!confirm(tool === "claude" ? t("hooks.unmanageConfirm") : t("codexHooks.unmanageConfirm"))) return;
    await api.stop();
    await load();
  }

  /** Adds Claude Code's command hooks the Codex list does not have yet (saved with Save). */
  async function copyFromClaude() {
    if (!draft) return;
    flow.setError(null);
    try {
      const r = await window.kitroom.claudeHooksForCodex();
      const have = new Set(Object.entries(draft).flatMap(([e, gs]) => gs.flatMap((g) => g.hooks.map((h) => JSON.stringify([e, g.matcher, h.command])))));
      const next = { ...draft };
      let added = 0;
      for (const [event, groups] of Object.entries(r.hooks)) {
        for (const g of groups) {
          const hooks = g.hooks.filter((h) => !have.has(JSON.stringify([event, g.matcher, h.command])));
          if (!hooks.length) continue;
          next[event] = [...(next[event] ?? []), { matcher: g.matcher, hooks }];
          added += hooks.length;
        }
      }
      setDraft(next);
      flow.setNotice({ text: t("codexHooks.copied", { n: added, skipped: r.skipped }) + (r.projectDir ? ` ${t("codexHooks.projectDir", { n: r.projectDir })}` : "") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  const setGroups = (event: string, groups: ClaudeHookGroup[]) => {
    if (!draft) return;
    const next = { ...draft };
    if (groups.length) next[event] = groups;
    else delete next[event];
    setDraft(next);
  };

  function addGroup(event: string, group: ClaudeHookGroup) {
    if (!draft) return;
    setDraft({ ...draft, [event]: [...(draft[event] ?? []), group] });
  }

  function addTemplate(tpl: GalleryTemplate) {
    if (tpl.kind !== "hook" || !draft) return;
    setPicking(false);
    const title = tpl.title[lang];
    const exists = (draft[tpl.event] ?? []).some((g) => g.hooks.some((h) => h.command === tpl.command));
    if (exists) {
      flow.setNotice({ text: t("gallery.already", { title }) });
      return;
    }
    addGroup(tpl.event, { matcher: tpl.matcher, hooks: [{ type: "command", command: tpl.command, ...(tpl.timeout ? { timeout: tpl.timeout } : {}) }] });
    flow.setNotice({ text: t("hooks.templateAdded", { title, event: tpl.event }) });
  }

  if (saved === undefined) return null;
  if (saved === null || !draft) {
    return tool === "claude" ? (
      <NotManaged text={t("hooks.notManaged")} button={t("hooks.import")} onStart={startManaging} />
    ) : (
      <NotManaged text={t("codexHooks.notManaged")} button={t("codexHooks.import")} onStart={startManaging} />
    );
  }

  const events = Object.keys(draft);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
      <p className="rounded border border-amber-900 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">{tool === "claude" ? t("hooks.warning") : t("codexHooks.warning")}</p>
      {events.length === 0 && <p className="text-xs text-neutral-500">{t("hooks.empty")}</p>}
      {events.map((event) => (
        <EventCard key={event} event={event} groups={draft[event]!} onChange={(g) => setGroups(event, g)} />
      ))}
      <div className="flex items-center gap-2">
        <select className="input w-auto font-mono text-xs" value={newEvent} onChange={(e) => setNewEvent(e.target.value)}>
          {api.events.map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
        <button className="btn" onClick={() => addGroup(newEvent, { matcher: "", hooks: [{ type: "command", command: "" }] })}>
          {t("hooks.addHook")}
        </button>
      </div>
      <p className="text-xs text-neutral-500">{t("hooks.syntax")}</p>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={save} disabled={!dirty}>
          {t("agents.save")}
        </button>
        {tool === "claude" ? (
          <button className="btn" onClick={() => setPicking(true)}>
            {t("permissions.addTemplate")}
          </button>
        ) : (
          <button className="btn" onClick={copyFromClaude}>
            {t("codexHooks.copyFromClaude")}
          </button>
        )}
        <button className="btn" onClick={stop}>
          {t("rules.unmanage")}
        </button>
        {dirty && <span className="self-center text-xs text-amber-400">{t("agents.unsaved")}</span>}
      </div>
      {picking && <TemplatePicker kind="hook" onPick={addTemplate} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** One event: its matcher groups, each with commands (other hook types read-only). */
function EventCard({ event, groups, onChange }: { event: string; groups: ClaudeHookGroup[]; onChange(groups: ClaudeHookGroup[]): void }) {
  const t = useT();
  const tool = TOOL_EVENTS.has(event);
  const setGroup = (i: number, g: ClaudeHookGroup | null) => onChange(groups.flatMap((x, j) => (j !== i ? [x] : g && g.hooks.length ? [g] : [])));

  return (
    <div className="rounded border border-neutral-800">
      <div className="border-b border-neutral-800 px-3 py-2">
        <span className="font-mono text-xs font-medium text-neutral-100">{event}</span>
        {CLAUDE_HOOK_EVENTS.includes(event) && <span className="ml-2 text-xs text-neutral-600">{t(`hooks.event.${event}` as Parameters<typeof t>[0])}</span>}
      </div>
      <div className="divide-y divide-neutral-900">
        {groups.map((g, i) => (
          <div key={g.ref ?? `new-${i}`} className="space-y-2 px-3 py-2">
            {(tool || g.matcher) && (
              <label className="flex items-center gap-2 text-xs text-neutral-400">
                {t("hooks.matcher")}
                <input
                  className="input w-64 font-mono text-xs"
                  value={g.matcher}
                  onChange={(e) => setGroup(i, { ...g, matcher: e.target.value })}
                  placeholder={t("hooks.matcherAll")}
                />
              </label>
            )}
            {g.hooks.map((h, k) => {
              const setHook = (next: typeof h | null) => setGroup(i, { ...g, hooks: g.hooks.flatMap((x, j) => (j !== k ? [x] : next ? [next] : [])) });
              return (
                <div key={h.ref ?? `new-${k}`} className="flex items-start gap-2">
                  {h.type === "command" ? (
                    <>
                      <textarea
                        className="input min-h-[36px] flex-1 font-mono text-xs"
                        rows={Math.min(4, Math.max(1, Math.ceil((h.command ?? "").length / 90)))}
                        value={h.command ?? ""}
                        onChange={(e) => setHook({ ...h, command: e.target.value })}
                        placeholder="./scripts/check.sh"
                      />
                      <input
                        className="input w-20 font-mono text-xs"
                        type="number"
                        min={1}
                        value={h.timeout ?? ""}
                        onChange={(e) => setHook({ ...h, timeout: e.target.value ? Number(e.target.value) : undefined })}
                        placeholder={t("hooks.timeout")}
                        title={t("hooks.timeoutTip")}
                      />
                    </>
                  ) : (
                    <p className="flex-1 rounded border border-neutral-800 bg-neutral-950 px-2 py-1.5 font-mono text-xs text-neutral-400" title={t("hooks.readOnlyTip")}>
                      {h.type} · {t("hooks.readOnly")}
                    </p>
                  )}
                  <button className="pt-1.5 text-xs text-neutral-500 hover:text-neutral-200" title={t("action.delete")} onClick={() => setHook(null)}>
                    ×
                  </button>
                </div>
              );
            })}
            <button className="text-xs text-sky-400 hover:text-sky-300" onClick={() => setGroup(i, { ...g, hooks: [...g.hooks, { type: "command", command: "" }] })}>
              + {t("hooks.addCommand")}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// output styles

const NEW_STYLE: ManagedOutputStyle = { id: "", keepCodingInstructions: true, body: "" };

function OutputStylesPanel({ flow, active, onDirty }: { flow: Flow; active: boolean; onDirty(dirty: boolean): void }) {
  const t = useT();
  const lang = useLang();
  const [list, setList] = useState<ManagedOutputStyle[] | null | undefined>(undefined);
  /** Id of the style being edited; "" = a new one. */
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<ManagedOutputStyle | null>(null);
  const [picking, setPicking] = useState(false);

  const original = list?.find((x) => x.id === selected) ?? (selected === "" ? NEW_STYLE : null);
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(original);
  useEffect(() => onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (all: ManagedOutputStyle[] | null, id: string | null) => {
    setList(all);
    const s = id === "" ? NEW_STYLE : all?.find((x) => x.id === id) ?? all?.[0] ?? null;
    setSelected(s ? s.id : null);
    setDraft(s);
  };
  const load = useCallback(async () => {
    const all = await window.kitroom.getOutputStyles();
    open(all, null);
  }, []);

  useEffect(() => {
    if (active && list === undefined) load().catch((e) => flow.setError(errorText(e)));
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(id: string) {
    if (dirty && !confirm(t("agents.discard"))) return;
    open(list ?? [], id);
  }

  async function startManaging() {
    flow.setError(null);
    try {
      const r = await window.kitroom.importOutputStyles();
      await load();
      const skipped = r.skipped.map((x) => `${x.name} (${t(`outputStyles.reason.${x.reason}`)})`).join(", ");
      flow.setNotice({
        text: [r.added.length ? t("outputStyles.imported", { n: r.added.length }) : t("outputStyles.importedEmpty"), skipped ? t("outputStyles.skipped", { list: skipped }) : ""]
          .filter(Boolean)
          .join(" "),
      });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function save() {
    if (!draft) return;
    flow.setError(null);
    try {
      const all = await window.kitroom.saveOutputStyle(draft, selected || undefined);
      open(all, draft.id.trim());
      flow.setNotice({ text: t("outputStyles.saved") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  async function remove() {
    if (!selected || !confirm(t("outputStyles.deleteConfirm", { name: selected }))) return;
    open(await window.kitroom.deleteOutputStyle(selected), null);
  }

  async function stop() {
    if (!confirm(t("outputStyles.unmanageConfirm"))) return;
    await window.kitroom.unmanageOutputStyles();
    await load();
  }

  function applyTemplate(tpl: Extract<GalleryTemplate, { kind: "outputStyle" }>) {
    setPicking(false);
    const taken = new Set((list ?? []).map((x) => x.id));
    let id = tpl.style.id;
    for (let i = 2; taken.has(id); i++) id = `${tpl.style.id}-${i}`;
    setSelected("");
    setDraft({ ...tpl.style, id });
    flow.setNotice({ text: t("outputStyles.templateUsed", { title: tpl.title[lang] }) });
  }

  if (list === undefined) return null;
  if (list === null) return <NotManaged text={t("outputStyles.notManaged")} button={t("outputStyles.import")} onStart={startManaging} />;
  const set = <K extends keyof ManagedOutputStyle>(k: K, v: ManagedOutputStyle[K]) => draft && setDraft({ ...draft, [k]: v });

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-56 shrink-0 flex-col border-r border-neutral-800">
        <ul className="flex-1 overflow-y-auto py-1">
          {list.length === 0 && selected !== "" && <li className="px-4 py-2 text-xs text-neutral-600">{t("outputStyles.empty")}</li>}
          {list.map((x) => (
            <li key={x.id}>
              <button
                onClick={() => pick(x.id)}
                className={`block w-full px-4 py-2 text-left ${x.id === selected ? "bg-neutral-800" : "hover:bg-neutral-900"}`}
              >
                <div className="truncate text-[13px] text-neutral-100">{x.name?.trim() || x.id}</div>
                <div className="truncate font-mono text-[11px] text-neutral-500">{x.id}.md</div>
              </button>
            </li>
          ))}
          {selected === "" && <li className="bg-neutral-800 px-4 py-2 text-[13px] text-neutral-300">{t("outputStyles.new")}</li>}
        </ul>
        <div className="flex flex-col gap-1 border-t border-neutral-800 p-2">
          <button className="btn" onClick={() => pick("")}>
            + {t("outputStyles.new")}
          </button>
          <button className="btn" onClick={() => (dirty && !confirm(t("agents.discard")) ? undefined : setPicking(true))}>
            {t("outputStyles.fromTemplate")}
          </button>
          <button className="text-xs text-neutral-500 hover:text-neutral-300" onClick={stop}>
            {t("rules.unmanage")}
          </button>
        </div>
      </div>

      {draft ? (
        <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-2 gap-4">
            <Field label={t("outputStyles.file")} hint={t("outputStyles.fileHint")}>
              <input className="input font-mono" value={draft.id} onChange={(e) => set("id", e.target.value)} placeholder="my-style" />
            </Field>
            <Field label={t("outputStyles.name")} hint={t("outputStyles.nameHint")}>
              <input className="input" value={draft.name ?? ""} onChange={(e) => set("name", e.target.value || undefined)} placeholder={draft.id || "My style"} />
            </Field>
          </div>
          <Field label={t("outputStyles.description")} hint={t("outputStyles.descriptionHint")}>
            <input className="input" value={draft.description ?? ""} onChange={(e) => set("description", e.target.value || undefined)} />
          </Field>
          <label className="flex items-start gap-2 text-[13px] text-neutral-200">
            <input type="checkbox" className="mt-1" checked={draft.keepCodingInstructions} onChange={(e) => set("keepCodingInstructions", e.target.checked)} />
            <span>
              {t("outputStyles.keep")}
              <span className="block text-xs text-neutral-500">{t("outputStyles.keepHint")}</span>
            </span>
          </label>
          <Field label={t("outputStyles.body")} hint={t("outputStyles.bodyHint")}>
            <textarea className="input min-h-[240px] font-mono text-xs" value={draft.body} onChange={(e) => set("body", e.target.value)} spellCheck={false} />
          </Field>
          {draft.extra && <p className="text-xs text-neutral-500">{t("outputStyles.extra", { keys: Object.keys(draft.extra).join(", ") })}</p>}
          <p className="text-xs text-neutral-500">{t("outputStyles.howToUse")}</p>
          <div className="flex gap-2">
            <button className="btn-primary" onClick={save} disabled={!dirty}>
              {t("agents.save")}
            </button>
            {selected && (
              <button className="btn" onClick={remove}>
                {t("action.delete")}
              </button>
            )}
            {dirty && <span className="self-center text-xs text-amber-400">{t("agents.unsaved")}</span>}
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center px-8 text-center text-neutral-500">{t("outputStyles.empty")}</div>
      )}
      {picking && <TemplatePicker kind="outputStyle" onPick={applyTemplate} onClose={() => setPicking(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// keybindings

function KeybindingsPanel({ flow, scope, active, onDirty }: { flow: Flow; scope: WriteScope; active: boolean; onDirty(dirty: boolean): void }) {
  const t = useT();
  const lang = useLang();
  const [saved, setSaved] = useState<ManagedKeybindings | null | undefined>(undefined);
  const [rows, setRows] = useState<ClaudeKeybinding[]>([]);
  const [picking, setPicking] = useState(false);

  const show = (k: ManagedKeybindings | null) => {
    setSaved(k);
    setRows(k?.bindings ?? []);
  };
  const load = useCallback(async () => show(await window.kitroom.getKeybindings()), []);
  useEffect(() => {
    if (active && saved === undefined && scope === "global") load().catch((e) => flow.setError(errorText(e)));
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = saved !== undefined && saved !== null && JSON.stringify(rows) !== JSON.stringify(saved.bindings);
  useEffect(() => onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  if (scope === "project") return <div className="flex flex-1 items-center justify-center px-8 text-center text-neutral-400">{t("keybindings.globalOnly")}</div>;
  if (saved === undefined) return null;
  if (saved === null)
    return (
      <NotManaged
        text={t("keybindings.notManaged")}
        button={t("keybindings.import")}
        onStart={async () => {
          flow.setError(null);
          try {
            const r = await window.kitroom.importKeybindings();
            await load();
            flow.setNotice({ text: r.bindings ? t("keybindings.imported", { n: r.bindings }) : t("keybindings.importedEmpty") });
          } catch (e) {
            flow.setError(errorText(e));
          }
        }}
      />
    );

  const set = (i: number, patch: Partial<ClaudeKeybinding>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const duplicate = (i: number) =>
    rows.some((r, j) => j !== i && r.context === rows[i]!.context && r.key.trim() && normalizeKeystroke(r.key) === normalizeKeystroke(rows[i]!.key));

  async function save() {
    flow.setError(null);
    try {
      show(await window.kitroom.saveKeybindings({ bindings: rows }));
      flow.setNotice({ text: t("keybindings.saved") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  function addTemplate(tpl: Extract<GalleryTemplate, { kind: "keybindings" }>) {
    setPicking(false);
    const fresh = tpl.bindings.filter((b) => !rows.some((r) => r.context === b.context && normalizeKeystroke(r.key) === normalizeKeystroke(b.key)));
    setRows([...rows, ...fresh]);
    flow.setNotice({ text: fresh.length ? t("keybindings.templateAdded", { title: tpl.title[lang], n: fresh.length }) : t("gallery.already", { title: tpl.title[lang] }) });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
      <p className="text-xs text-neutral-500">{t("keybindings.syntax")}</p>
      <table className="w-full text-xs">
        <thead className="text-left text-neutral-500">
          <tr>
            <th className="w-44 pb-1 font-normal">{t("keybindings.context")}</th>
            <th className="w-48 pb-1 font-normal">{t("keybindings.key")}</th>
            <th className="pb-1 font-normal">{t("keybindings.action")}</th>
            <th className="w-16 pb-1 font-normal">{t("keybindings.off")}</th>
            <th className="w-6" />
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={5} className="py-3 text-neutral-600">
                {t("keybindings.empty")}
              </td>
            </tr>
          )}
          {rows.map((r, i) => {
            const problem = r.key.trim() ? keystrokeProblem(r.key) : null;
            const known = CLAUDE_KEYBINDING_ACTIONS[r.context] ?? [];
            const unknownAction = r.action !== null && r.action.trim() !== "" && !r.action.startsWith("command:") && !Object.values(CLAUDE_KEYBINDING_ACTIONS).some((a) => a.includes(r.action!));
            return (
              <tr key={i} className="align-top">
                <td className="py-1 pr-2">
                  <select className="input text-xs" value={r.context} onChange={(e) => set(i, { context: e.target.value })}>
                    {[...new Set([...CLAUDE_KEYBINDING_CONTEXTS, r.context])].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-1 pr-2">
                  <input className="input font-mono text-xs" value={r.key} onChange={(e) => set(i, { key: e.target.value })} placeholder="ctrl+e" spellCheck={false} />
                  {problem && <p className="mt-0.5 text-[11px] text-red-400">{t(`keybindings.problem.${problem}`)}</p>}
                  {!problem && duplicate(i) && <p className="mt-0.5 text-[11px] text-red-400">{t("keybindings.duplicate")}</p>}
                </td>
                <td className="py-1 pr-2">
                  <input
                    className="input font-mono text-xs"
                    list={`kitroom-actions-${r.context}`}
                    value={r.action ?? ""}
                    disabled={r.action === null}
                    onChange={(e) => set(i, { action: e.target.value })}
                    placeholder={r.action === null ? t("keybindings.offHint") : "chat:externalEditor, command:compact"}
                    spellCheck={false}
                  />
                  <datalist id={`kitroom-actions-${r.context}`}>
                    {known.map((a) => (
                      <option key={a} value={a} />
                    ))}
                  </datalist>
                  {unknownAction && <p className="mt-0.5 text-[11px] text-amber-400">{t("keybindings.unknownAction")}</p>}
                </td>
                <td className="py-1 pr-2 pt-2.5">
                  <input type="checkbox" checked={r.action === null} title={t("keybindings.offHint")} onChange={(e) => set(i, { action: e.target.checked ? null : "" })} />
                </td>
                <td className="py-1 pt-2">
                  <button className="text-neutral-500 hover:text-neutral-200" title={t("action.delete")} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="flex gap-3 text-xs">
        <button className="text-sky-400 hover:text-sky-300" onClick={() => setRows([...rows, { context: "Chat", key: "", action: "" }])}>
          + {t("keybindings.add")}
        </button>
        <button className="text-sky-400 hover:text-sky-300" onClick={() => setPicking(true)}>
          {t("keybindings.fromTemplate")}
        </button>
      </div>
      <p className="text-xs text-neutral-500">{t("keybindings.reserved")}</p>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={save} disabled={!dirty}>
          {t("agents.save")}
        </button>
        <button
          className="btn"
          onClick={async () => {
            if (!confirm(t("keybindings.unmanageConfirm"))) return;
            await window.kitroom.unmanageKeybindings();
            await load();
          }}
        >
          {t("rules.unmanage")}
        </button>
        {dirty && <span className="self-center text-xs text-amber-400">{t("agents.unsaved")}</span>}
      </div>
      {picking && <TemplatePicker kind="keybindings" onPick={addTemplate} onClose={() => setPicking(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// off in this project (#10)

function LocalOffPanel({ flow, scope, active, onDirty }: { flow: Flow; scope: WriteScope; active: boolean; onDirty(dirty: boolean): void }) {
  const t = useT();
  const [state, setState] = useState<ClaudeLocalState | undefined>(undefined);
  const [skills, setSkills] = useState<string[]>([]);
  const [mcpjson, setMcpjson] = useState<string[]>([]);

  const show = (s: ClaudeLocalState) => {
    setState(s);
    setSkills(s.off.skills);
    setMcpjson(s.off.mcpjson);
  };
  const load = useCallback(async () => show(await window.kitroom.getLocalOff()), []);
  useEffect(() => {
    if (active && state === undefined && scope === "project") load().catch((e) => flow.setError(errorText(e)));
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const dirty = state !== undefined && (!same(skills, state.off.skills) || !same(mcpjson, state.off.mcpjson));
  useEffect(() => onDirty(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  if (scope !== "project") return <div className="flex flex-1 items-center justify-center px-8 text-center text-neutral-400">{t("localOff.projectOnly")}</div>;
  if (state === undefined) return null;

  const toggle = (list: string[], set: (v: string[]) => void, name: string, on: boolean) => set(on ? list.filter((n) => n !== name) : [...list, name]);

  async function save() {
    flow.setError(null);
    try {
      show(await window.kitroom.saveLocalOff({ skills, mcpjson }));
      flow.setNotice({ text: t("localOff.saved") });
    } catch (e) {
      flow.setError(errorText(e));
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 text-sm">
      <p className="text-xs text-neutral-500">{t("localOff.where")}</p>
      <section className="space-y-1">
        <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("localOff.skills")}</h3>
        {state.skills.length === 0 ? (
          <p className="text-xs text-neutral-500">{t("reach.none")}</p>
        ) : (
          <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
            {state.skills.map((s) => {
              const on = !skills.includes(s.name);
              return (
                <li key={s.name} className="flex items-center gap-2 px-2 py-1 text-xs">
                  <label className="flex min-w-0 flex-1 items-center gap-2">
                    <input type="checkbox" checked={on} onChange={() => toggle(skills, setSkills, s.name, on)} />
                    <span className={`truncate ${on ? "text-neutral-200" : "text-neutral-500 line-through"}`}>{s.name}</span>
                  </label>
                  <span className="shrink-0 text-neutral-500">{t(s.from === "global" ? "reach.from.global" : "reach.from.project")}</span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-neutral-500">{t("localOff.pluginSkills")}</p>
      </section>
      <section className="space-y-1">
        <h3 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t("localOff.mcp")}</h3>
        {state.mcpjson.length === 0 ? (
          <p className="text-xs text-neutral-500">{t("localOff.noMcpjson")}</p>
        ) : (
          <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
            {state.mcpjson.map((name) => {
              const on = !mcpjson.includes(name);
              return (
                <li key={name} className="flex items-center gap-2 px-2 py-1 text-xs">
                  <label className="flex min-w-0 flex-1 items-center gap-2">
                    <input type="checkbox" checked={on} onChange={() => toggle(mcpjson, setMcpjson, name, on)} />
                    <span className={`truncate ${on ? "text-neutral-200" : "text-neutral-500 line-through"}`}>{name}</span>
                  </label>
                  <span className="shrink-0 text-neutral-500">.mcp.json</span>
                </li>
              );
            })}
          </ul>
        )}
        {state.otherMcp.length > 0 && <p className="text-xs text-neutral-500">{t("localOff.otherMcp", { names: state.otherMcp.join(", ") })}</p>}
      </section>
      <p className="text-xs text-neutral-500">{t("localOff.reload")}</p>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={save} disabled={!dirty && state.managed}>
          {t("agents.save")}
        </button>
        {state.managed && (
          <button
            className="btn"
            onClick={async () => {
              if (!confirm(t("localOff.unmanageConfirm"))) return;
              await window.kitroom.unmanageLocalOff();
              await load();
            }}
          >
            {t("rules.unmanage")}
          </button>
        )}
        {dirty && <span className="self-center text-xs text-amber-400">{t("agents.unsaved")}</span>}
        {!state.managed && !dirty && <span className="self-center text-xs text-neutral-500">{t("localOff.notManaged")}</span>}
      </div>
    </div>
  );
}

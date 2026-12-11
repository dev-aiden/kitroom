import { useState } from "react";
import type { BundleChoices, BundleImportItem, BundleImportPlan, BundleItemKind, WriteScope } from "../../../shared/api";
import { errorText } from "../format";
import { useT } from "../i18n";
import { Badge } from "./Badges";
import { DiffView } from "./DiffView";

const KIND_ORDER: BundleItemKind[] = ["agent", "skill", "rule", "mcp", "permissions", "hooks", "general", "outputStyle", "keybindings"];
type Single = "rule" | "permissions" | "hooks" | "general" | "keybindings";
const SINGLE = new Set<BundleItemKind>(["rule", "permissions", "hooks", "general", "keybindings"]);
const key = (i: { kind: string; id: string }) => `${i.kind}:${i.id}`;

const STATUS_STYLE: Record<BundleImportItem["status"], string> = {
  new: "border-emerald-800 text-emerald-300",
  adds: "border-sky-800 text-sky-300",
  differs: "border-amber-800 text-amber-300",
  same: "border-neutral-700 text-neutral-500",
};

/**
 * Shows what a bundle would change in the current scope and imports the chosen items
 * into Kitroom's originals. The tools change only on the next "Preview & apply".
 */
export function ImportDialog({
  id,
  initial,
  initialChoices,
  standard,
  scope,
  onClose,
  onImported,
}: {
  id: string;
  initial: BundleImportPlan;
  /** Preset choices (following a standard keeps the user's settings on top). */
  initialChoices?: BundleChoices;
  /** Adopting the bundle as the scope's standard (#30). */
  standard?: boolean;
  scope: WriteScope;
  onClose(): void;
  onImported(n: number): void;
}) {
  const t = useT();
  const [plan, setPlan] = useState(initial);
  const [choices, setChoices] = useState<BundleChoices>(initialChoices ?? {});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const usable = (i: BundleImportItem) => !i.error && !i.unavailable;
  const choice = (i: BundleImportItem) => choices[key(i)] ?? { include: true, overwrite: false };
  const chosen = plan.items.filter((i) => usable(i) && choice(i).include && i.status !== "same");

  async function change(i: BundleImportItem, patch: Partial<{ include: boolean; overwrite: boolean }>) {
    const next = { ...choices, [key(i)]: { ...choice(i), ...patch } };
    setChoices(next);
    try {
      setPlan(await window.kitroom.planBundle(id, next));
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function doImport() {
    setBusy(true);
    setError(null);
    try {
      const r = await window.kitroom.importBundle(id, choices, secrets, plan.token);
      onImported(r.items.length);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const label = (i: BundleImportItem) => (SINGLE.has(i.kind) ? t(`bundle.single.${i.kind as Single}`) : i.id);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/75 backdrop-blur-[1px] p-8">
      <div className="flex max-h-full w-full max-w-4xl flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl">
        <header className="border-b border-neutral-800 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-100">{t(standard ? "standard.adoptTitle" : "bundle.importTitle", { name: plan.name || t("bundle.unnamed") })}</h2>
          {plan.description && <p className="mt-1 text-xs text-neutral-300">{plan.description}</p>}
          <p className="mt-1 text-xs text-neutral-400">{t(scope === "project" ? "bundle.importIntroProject" : "bundle.importIntro")}</p>
          {standard && <p className="mt-1 text-xs text-sky-300">{t("standard.adoptIntro")}</p>}
        </header>

        {(plan.commands.length > 0 || plan.imported.length > 0) && (
          <div className="space-y-1 border-b border-amber-900 bg-amber-950/40 px-5 py-2 text-xs text-amber-200">
            {plan.imported.length > 0 && <p>{t("bundle.importedFirst", { kinds: plan.imported.map((k) => t(`bundle.kind.${k}`)).join(", ") })}</p>}
            {plan.commands.length > 0 && (
              <div>
                <p>{t("bundle.commands")}</p>
                <ul className="mt-1 space-y-0.5">
                  {plan.commands.map((c, n) => (
                    <li key={n} className="break-all font-mono">
                      {c.event}: {c.command}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {KIND_ORDER.filter((k) => plan.items.some((i) => i.kind === k)).map((kind) => (
            <div key={kind}>
              <h3 className="mb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t(`bundle.kind.${kind}`)}</h3>
              <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
                {plan.items
                  .filter((i) => i.kind === kind)
                  .map((i) => {
                    const c = choice(i);
                    const on = usable(i) && c.include && i.status !== "same";
                    return (
                      <li key={key(i)} className="px-3 py-2 text-xs">
                        <div className="flex items-center gap-2">
                          <input type="checkbox" disabled={!usable(i) || i.status === "same"} checked={on} onChange={(e) => change(i, { include: e.target.checked })} />
                          <span className={SINGLE.has(kind) ? "text-neutral-200" : "font-mono text-neutral-200"}>{label(i)}</span>
                          {usable(i) && <Badge className={STATUS_STYLE[i.status]}>{t(`bundle.status.${i.status}`)}</Badge>}
                          {i.status !== "same" && usable(i) && (
                            <button className="ml-auto text-neutral-500 hover:text-neutral-200" onClick={() => setOpen(open === key(i) ? null : key(i))}>
                              {open === key(i) ? t("preview.hideDiff") : t("preview.showDiff")}
                            </button>
                          )}
                        </div>
                        {i.unavailable && <p className="mt-1 text-neutral-500">{t("bundle.unavailable")}</p>}
                        {i.error && <p className="mt-1 text-red-400">{t("bundle.itemError", { error: i.error })}</p>}
                        {usable(i) && i.conflict && on && (
                          <label className="mt-1 flex items-center gap-2 text-amber-300">
                            <input type="checkbox" checked={c.overwrite} onChange={(e) => change(i, { overwrite: e.target.checked })} />
                            {t(i.merged ? "bundle.overwriteMerged" : "bundle.overwrite")}
                          </label>
                        )}
                        {on && i.secrets.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {i.secrets.map((s) => {
                              const k = `${key(i)}:${s.variable}`;
                              return (
                                <label key={k} className="flex items-center gap-2">
                                  <span className="w-56 shrink-0 truncate font-mono text-neutral-400" title={s.field}>
                                    {s.variable}
                                  </span>
                                  <input
                                    type="password"
                                    className="input min-w-0 flex-1 font-mono text-xs"
                                    value={secrets[k] ?? ""}
                                    placeholder={t("bundle.secretPlaceholder", { variable: s.variable })}
                                    onChange={(e) => setSecrets({ ...secrets, [k]: e.target.value })}
                                  />
                                </label>
                              );
                            })}
                          </div>
                        )}
                        {open === key(i) && (
                          <div className="mt-2">
                            <DiffView before={i.before} after={i.after} />
                          </div>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
          {plan.items.some((i) => i.secrets.length) && <p className="text-xs text-neutral-500">{t("bundle.secretsHint")}</p>}
          {error && <p className="text-xs text-red-400">{error}</p>}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-neutral-800 px-5 py-3">
          <span className="mr-auto text-xs text-neutral-500">{t("bundle.importNote")}</span>
          <button className="btn" onClick={onClose}>
            {t("action.cancel")}
          </button>
          <button className="btn-primary" disabled={busy || (!standard && chosen.length === 0)} onClick={doImport}>
            {t(standard ? "standard.adopt" : "bundle.import", { n: chosen.length })}
          </button>
        </footer>
      </div>
    </div>
  );
}

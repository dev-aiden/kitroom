import { useEffect, useState } from "react";
import type { BundleCandidate, BundleItemKind, BundleItemRef, WriteScope } from "../../../shared/api";
import { errorText } from "../format";
import { useT } from "../i18n";

const KIND_ORDER: BundleItemKind[] = ["agent", "skill", "rule", "mcp", "permissions", "hooks", "general", "outputStyle", "keybindings"];
type Single = "rule" | "permissions" | "hooks" | "general" | "keybindings";
const SINGLE = new Set<BundleItemKind>(["rule", "permissions", "hooks", "general", "keybindings"]);
const key = (r: BundleItemRef) => `${r.kind}:${r.id}`;

/** Chooses items of the current scope and saves them as one bundle file. Secret values never reach this dialog. */
export function ExportDialog({ scope, onClose, onSaved }: { scope: WriteScope; onClose(): void; onSaved(path: string): void }) {
  const t = useT();
  const [items, setItems] = useState<BundleCandidate[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    window.kitroom
      .bundleCandidates()
      .then((list) => {
        setItems(list);
        setPicked(new Set(list.filter((c) => !c.blocked).map(key)));
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  const toggle = (k: string) => setPicked((p) => (p.has(k) ? new Set([...p].filter((x) => x !== k)) : new Set([...p, k])));
  const allowed = (items ?? []).filter((c) => !c.blocked);
  const chosen = allowed.filter((c) => picked.has(key(c)));
  const variables = [...new Set(chosen.flatMap((c) => c.secrets.map((s) => s.variable)))];

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const path = await window.kitroom.exportBundle(
        chosen.map(({ kind, id }) => ({ kind, id })),
        { name, description },
      );
      if (path) onSaved(path);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/75 backdrop-blur-[1px] p-8">
      <div className="flex max-h-full w-full max-w-2xl flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl">
        <header className="border-b border-neutral-800 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-100">{t("bundle.exportTitle")}</h2>
          <p className="mt-1 text-xs text-neutral-400">{t(scope === "project" ? "bundle.exportIntroProject" : "bundle.exportIntro")}</p>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-[1fr_1.4fr] gap-3">
            <label className="space-y-1">
              <span className="text-xs text-neutral-400">{t("bundle.name")}</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("bundle.namePlaceholder")} />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-neutral-400">{t("bundle.description")}</span>
              <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("bundle.descriptionPlaceholder")} />
            </label>
          </div>

          {items?.length === 0 && <p className="text-xs text-neutral-500">{t("bundle.nothing")}</p>}
          {items && items.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-neutral-400">{t("bundle.items", { n: chosen.length, total: allowed.length })}</span>
                <button className="ml-auto text-neutral-500 hover:text-neutral-200" onClick={() => setPicked(new Set(allowed.map(key)))}>
                  {t("bundle.all")}
                </button>
                <button className="text-neutral-500 hover:text-neutral-200" onClick={() => setPicked(new Set())}>
                  {t("bundle.none")}
                </button>
              </div>
              {KIND_ORDER.filter((k) => items.some((c) => c.kind === k)).map((kind) => (
                <div key={kind}>
                  <h3 className="mb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-500">{t(`bundle.kind.${kind}`)}</h3>
                  <ul className="space-y-1">
                    {items
                      .filter((c) => c.kind === kind)
                      .map((c) => (
                        <li key={key(c)}>
                          <label className={`flex items-start gap-2 text-xs ${c.blocked ? "opacity-60" : ""}`}>
                            <input type="checkbox" className="mt-0.5" disabled={Boolean(c.blocked)} checked={picked.has(key(c)) && !c.blocked} onChange={() => toggle(key(c))} />
                            <span className="min-w-0">
                              <span className={SINGLE.has(kind) ? "text-neutral-200" : "font-mono text-neutral-200"}>
                                {SINGLE.has(kind) ? t(`bundle.single.${kind as Single}`) : c.id}
                              </span>
                              {c.blocked && (
                                <span className="block text-amber-400">
                                  {t("bundle.blocked", { kinds: c.blocked.map((k) => t(`preview.token.${k}`)).join(", ") })}
                                </span>
                              )}
                              {c.secrets.length > 0 && (
                                <span className="block text-neutral-500">{t("bundle.secrets", { vars: c.secrets.map((s) => `\${${s.variable}}`).join(", ") })}</span>
                              )}
                            </span>
                          </label>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
          {variables.length > 0 && <p className="text-xs text-sky-300">{t("bundle.secretsNote", { n: variables.length })}</p>}
          {error && <p className="text-xs text-red-400">{error}</p>}
        </div>

        <footer className="flex justify-end gap-2 border-t border-neutral-800 px-5 py-3">
          <button className="btn" onClick={onClose}>
            {t("action.cancel")}
          </button>
          <button className="btn-primary" disabled={busy || chosen.length === 0} onClick={save}>
            {t("bundle.save", { n: chosen.length })}
          </button>
        </footer>
      </div>
    </div>
  );
}

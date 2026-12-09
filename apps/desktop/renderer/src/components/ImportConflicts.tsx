// Items imported with Claude Code's version while Codex had another (#39):
// a bar above the list, and a dialog to compare both and pick one per item.
import { useCallback, useEffect, useState } from "react";
import type { ToolId } from "@kitroom/model";
import type { ConflictKind, ImportConflict } from "../../../shared/api";
import { errorText } from "../format";
import { useT } from "../i18n";
import { DiffView } from "./DiffView";
import { TOOL_LABEL } from "./Form";

/** Conflicts of the given kinds; reload after an import or save. */
export function useImportConflicts(kinds: ConflictKind[]): [ImportConflict[], () => Promise<void>] {
  const [list, setList] = useState<ImportConflict[]>([]);
  const key = kinds.join(",");
  const reload = useCallback(async () => {
    // Only reads the tools' files; a failure just means no bar.
    const all: ImportConflict[] = await window.kitroom.importConflicts().catch(() => []);
    setList(all.filter((c) => key.split(",").includes(c.kind)));
  }, [key]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return [list, reload];
}

export function ConflictBar({ list, onChanged }: { list: ImportConflict[]; onChanged(): Promise<void> }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  return (
    <>
      <div className="flex items-center gap-3 border-b border-amber-900/50 bg-amber-950/20 px-5 py-2 text-xs text-amber-300">
        <span className="min-w-0 flex-1">{t("conflict.bar", { n: list.length, names: list.map((c) => c.name).join(", ") })}</span>
        <button className="btn shrink-0" onClick={() => setOpen(true)}>
          {t("conflict.open")}
        </button>
      </div>
      {open && <ConflictDialog list={list} onChanged={onChanged} onClose={() => setOpen(false)} />}
    </>
  );
}

function ConflictDialog({ list, onChanged, onClose }: { list: ImportConflict[]; onChanged(): Promise<void>; onClose(): void }) {
  const t = useT();
  const [shown, setShown] = useState<string | null>(list[0] ? `${list[0].kind}:${list[0].name}` : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function use(c: ImportConflict, tool: ToolId) {
    if (c.using === tool) return;
    setBusy(true);
    setError(null);
    try {
      await window.kitroom.resolveImportConflict(c.kind, c.name, tool);
      await onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/75 p-8 backdrop-blur-[1px]">
      <div className="flex max-h-full w-full max-w-3xl flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl">
        <header className="border-b border-neutral-800 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-100">{t("conflict.title")}</h2>
          <p className="mt-1 text-xs text-neutral-400">{t("conflict.intro")}</p>
        </header>
        <ul className="min-h-0 flex-1 divide-y divide-neutral-800 overflow-y-auto">
          {list.map((c) => {
            const key = `${c.kind}:${c.name}`;
            return (
              <li key={key} className="px-5 py-3">
                <div className="flex items-center gap-4">
                  <span className="min-w-0 flex-1 truncate text-sm text-neutral-100">
                    <span className="mr-2 text-xs text-neutral-500">{t(`preview.lossyType.${c.kind}`)}</span>
                    {c.name}
                  </span>
                  {(["claude", "codex"] as const).map((tool) => (
                    <label key={tool} className="flex items-center gap-1.5 text-sm">
                      <input type="radio" name={key} checked={c.using === tool} disabled={busy} onChange={() => void use(c, tool)} />
                      {t("conflict.use", { tool: TOOL_LABEL[tool] })}
                    </label>
                  ))}
                  <button className="text-xs text-neutral-400 hover:text-neutral-200" onClick={() => setShown(shown === key ? null : key)}>
                    {shown === key ? t("preview.hideDiff") : t("preview.showDiff")}
                  </button>
                </div>
                {shown === key && (
                  <div className="mt-2">
                    <p className="mb-1 text-[11px] text-neutral-500">{t("conflict.legend")}</p>
                    <DiffView before={c.claude} after={c.codex} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <footer className="flex items-center gap-3 border-t border-neutral-800 px-5 py-3">
          {error && <span className="text-xs text-red-400">{error}</span>}
          <span className="flex-1 text-xs text-neutral-500">{t("conflict.footer")}</span>
          <button className="btn-primary" onClick={onClose}>
            {t("action.close")}
          </button>
        </footer>
      </div>
    </div>
  );
}

// Claude Code vs Codex in the current scope (#38): how many of each kind every
// tool has after the next apply, and the items only one has, with a button to
// add the other tool. Only Kitroom's lists change; the next apply writes them.
import { useCallback, useEffect, useState } from "react";
import type { ParityGroup, ParityItem, WriteScope } from "../../../shared/api";
import { errorText } from "../format";
import { useT, type T } from "../i18n";
import { Badge } from "./Badges";
import { TOOL_LABEL } from "./Form";

const REASON = /\(([a-z-]+)\)\.?$/;

function reasonText(t: T, e: unknown): string {
  const m = REASON.exec(errorText(e));
  if (m?.[1] === "not-found") return t("parity.gone");
  return m ? t("parity.failed", { reason: t(`import.reason.${m[1]}` as Parameters<T>[0]) }) : errorText(e);
}

export function ParityDialog({ scope, onClose }: { scope: WriteScope; onClose(changed: boolean): void }) {
  const t = useT();
  const [groups, setGroups] = useState<ParityGroup[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => setGroups(await window.kitroom.parityReport()), []);
  useEffect(() => {
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  async function match(kind: ParityGroup["kind"], items: ParityItem[]) {
    setBusy(true);
    setError(null);
    try {
      for (const i of items) {
        try {
          await window.kitroom.matchParity(kind, i.name);
          setChanged(true);
        } catch (e) {
          setError(`${i.name}: ${reasonText(t, e)}`);
        }
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  const label = (g: ParityGroup, i: ParityItem) => (g.kind === "rule" ? t(`parity.ruleFile.${i.tool}`) : i.name);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/75 p-8 backdrop-blur-[1px]">
      <div className="flex max-h-full w-full max-w-2xl flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl">
        <header className="border-b border-neutral-800 px-5 py-4">
          <h2 className="text-base font-semibold text-neutral-100">{t("parity.title")}</h2>
          <p className="mt-1 text-xs text-neutral-400">{t(scope === "project" ? "parity.introProject" : "parity.intro")}</p>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!groups ? (
            <p className="px-5 py-4 text-sm text-neutral-500">{t("overview.loading")}</p>
          ) : (
            groups.map((g) => (
              <section key={g.kind} className="border-b border-neutral-800 px-5 py-3">
                <div className="flex items-center gap-3">
                  <h3 className="text-sm font-medium text-neutral-100">{t(`parity.kind.${g.kind}`)}</h3>
                  <span className="text-xs text-neutral-500">
                    {TOOL_LABEL.claude} {g.counts.claude} · {TOOL_LABEL.codex} {g.counts.codex}
                  </span>
                  {g.only.length > 1 && (
                    <button className="btn ml-auto" disabled={busy} onClick={() => void match(g.kind, g.only)}>
                      {t("parity.matchAll", { n: g.only.length })}
                    </button>
                  )}
                </div>
                {g.only.length === 0 ? (
                  <p className="mt-1 text-xs text-neutral-500">{t("parity.same")}</p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {g.only.map((i) => (
                      <li key={i.tool + i.name} className="flex items-center gap-2 text-sm">
                        <span className="min-w-0 truncate text-neutral-200">{label(g, i)}</span>
                        <Badge className="border-neutral-700 text-neutral-400">{t("parity.onlyIn", { tool: TOOL_LABEL[i.tool] })}</Badge>
                        {!i.managed && <Badge className="border-neutral-800 text-neutral-500">{t("parity.notManaged")}</Badge>}
                        <button className="btn ml-auto shrink-0" disabled={busy} onClick={() => void match(g.kind, [i])}>
                          {t("parity.addTo", { tool: TOOL_LABEL[i.tool === "claude" ? "codex" : "claude"] })}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))
          )}
        </div>
        <footer className="flex items-center gap-3 border-t border-neutral-800 px-5 py-3">
          {error ? <span className="flex-1 text-xs text-red-400">{error}</span> : <span className="flex-1 text-xs text-neutral-500">{t("parity.footer")}</span>}
          <button className="btn-primary" onClick={() => onClose(changed)}>
            {t("action.close")}
          </button>
        </footer>
      </div>
    </div>
  );
}

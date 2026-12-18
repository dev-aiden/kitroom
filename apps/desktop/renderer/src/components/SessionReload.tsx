import type { ReloadKind } from "@kitroom/model";
import { useT, type MessageKey } from "../i18n";

type T = ReturnType<typeof useT>;

/** One line per kind: how an open Claude Code session picks the change up (#13). */
export function reloadLines(t: T, kinds: readonly ReloadKind[] | undefined): string[] {
  return (kinds ?? []).map((k) => t(`reload.${k}` as MessageKey));
}

/** Shown under the preview: Kitroom does not touch running sessions, it only says what Claude Code does. */
export function SessionReloadNote({ kinds }: { kinds: readonly ReloadKind[] | undefined }) {
  const t = useT();
  const lines = reloadLines(t, kinds);
  if (!lines.length) return null;
  return (
    <div className="border-t border-neutral-800 bg-neutral-950/40 px-5 py-2 text-xs text-neutral-400">
      <p className="font-medium text-neutral-300">{t("reload.title")}</p>
      <ul className="mt-1 space-y-0.5">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

// What Codex does not get from an item (same rules as the preview's codex-lossy
// warning). No mark means the item carries over to Codex as it is.
import { useCallback, useEffect, useState } from "react";
import type { LossyField, LossyItem } from "../../../shared/api";
import { useT, type T } from "../i18n";
import { Badge } from "./Badges";
import { TOOL_LABEL } from "./Form";

export function lossText(t: T, f: LossyField): string {
  switch (f.kind) {
    case "key":
      return f.key;
    case "header":
      return t("preview.lossy.header", { name: f.name });
    case "env":
      return t("preview.lossy.env", { name: f.name });
    case "import":
      return t("preview.lossy.import", { path: f.path });
    case "size":
      return t("preview.lossy.size", { kb: Math.ceil(f.bytes / 1024) });
    default:
      return t(`preview.lossy.${f.kind}`);
  }
}

/** Codex losses of the stored items, keyed `type:name`; reload after saving. */
export function useCodexLoss(): [Record<string, LossyField[]>, () => Promise<void>] {
  const [map, setMap] = useState<Record<string, LossyField[]>>({});
  const reload = useCallback(async () => {
    // Only reads Kitroom's own lists; a failure just means no marks.
    const items: LossyItem[] = await window.kitroom.codexLoss().catch(() => []);
    setMap(Object.fromEntries(items.map((i) => [`${i.type}:${i.name}`, i.fields])));
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return [map, reload];
}

/** The Codex chip in a list row: amber with the details when Codex gets the item only in part. */
export function CodexChip({ fields }: { fields?: LossyField[] }) {
  const t = useT();
  if (!fields?.length) return <Badge className="border-neutral-700 text-neutral-400">{TOOL_LABEL.codex}</Badge>;
  return (
    <Badge className="border-amber-700 text-amber-400" title={fields.map((f) => lossText(t, f)).join("\n")}>
      {t("loss.chip")}
    </Badge>
  );
}

/** Under the tool picker: what to check in Codex for the saved item. */
export function LossHint({ fields }: { fields?: LossyField[] }) {
  const t = useT();
  if (!fields?.length) return null;
  return (
    <div className="mt-2 rounded border border-amber-800/60 bg-amber-950/20 px-3 py-2 text-xs text-amber-300">
      <p>{t("loss.hint")}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {fields.map((f, i) => (
          <li key={i}>{lossText(t, f)}</li>
        ))}
      </ul>
    </div>
  );
}

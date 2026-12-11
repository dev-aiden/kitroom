// Marks for items that came from the standard (#30): "Standard" when still as the
// standard has it, "Changed from standard" when the user changed it here.
import { useCallback, useEffect, useState } from "react";
import type { StandardOrigin } from "../../../shared/api";
import { SOURCE_CHANGED } from "../apply-flow";
import { useT } from "../i18n";
import { Badge } from "./Badges";

export function useStandardOrigins(): [Record<string, StandardOrigin>, () => Promise<void>] {
  const [map, setMap] = useState<Record<string, StandardOrigin>>({});
  const reload = useCallback(async () => {
    // Only reads Kitroom's own lists; a failure just means no marks.
    setMap(await window.kitroom.standardOrigins().catch(() => ({})));
  }, []);
  useEffect(() => {
    void reload();
    const on = () => void reload();
    window.addEventListener(SOURCE_CHANGED, on);
    return () => window.removeEventListener(SOURCE_CHANGED, on);
  }, [reload]);
  return [map, reload];
}

export function OriginBadge({ origin }: { origin?: StandardOrigin }) {
  const t = useT();
  if (!origin) return null;
  return origin === "standard" ? (
    <Badge className="border-sky-800 text-sky-300" title={t("standard.markTip")}>
      {t("standard.mark")}
    </Badge>
  ) : (
    <Badge className="border-amber-800 text-amber-300" title={t("standard.markChangedTip")}>
      {t("standard.markChanged")}
    </Badge>
  );
}

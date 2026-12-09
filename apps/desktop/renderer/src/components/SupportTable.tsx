// Overview → Compare: what each detected tool supports and what Kitroom does with it.
import type { ToolId } from "@kitroom/model";
import { SUPPORT, SUPPORT_FEATURES, type SupportCell, type SupportLevel } from "@kitroom/model/support";
import { useT } from "../i18n";
import { Badge } from "./Badges";
import { TOOL_LABEL } from "./Form";

const LEVEL_STYLE: Record<SupportLevel, string> = {
  yes: "border-emerald-800 text-emerald-300",
  partial: "border-amber-700 text-amber-400",
  no: "border-neutral-700 text-neutral-500",
  unknown: "border-neutral-800 text-neutral-600",
};

function Cell({ cell }: { cell: SupportCell }) {
  const t = useT();
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge className={LEVEL_STYLE[cell.level]}>{t(`support.level.${cell.level}`)}</Badge>
      {cell.kitroom && <span className="text-[11px] text-neutral-400">{t(`support.kitroom.${cell.kitroom}`)}</span>}
      {cell.note && <span className="text-[11px] leading-snug text-neutral-500">{t(`support.note.${cell.note}` as Parameters<typeof t>[0])}</span>}
    </div>
  );
}

export function SupportTable({ tools }: { tools: ToolId[] }) {
  const t = useT();
  return (
    <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
      <p className="mb-3 max-w-3xl text-xs text-neutral-500">{t("support.intro")}</p>
      <table className="w-full max-w-5xl table-fixed border-collapse text-sm">
        <thead>
          <tr className="border-b border-neutral-800 text-left text-xs text-neutral-500">
            <th className="w-40 py-2 pr-4 font-medium" />
            {tools.map((tool) => (
              <th key={tool} className="py-2 pr-4 font-medium text-neutral-300">
                {TOOL_LABEL[tool]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {SUPPORT_FEATURES.map((f) => (
            <tr key={f} className="border-b border-neutral-900 align-top">
              <td className="py-2.5 pr-4 text-neutral-200">{t(`support.feature.${f}`)}</td>
              {tools.map((tool) => (
                <td key={tool} className="py-2.5 pr-4">
                  <Cell cell={SUPPORT[f][tool]} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

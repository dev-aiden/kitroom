// How often MCP servers and skills were used (#46). Counted only when the user
// presses Count, from the CLIs' own session logs on this computer; only names,
// counts and dates come back. Kitroom's items with no use are listed too.
import { useState } from "react";
import type { ManagedMcpServer, ManagedSkill } from "@kitroom/model";
import type { ToolUsage, UsageEntry, UsageReport, WriteScope } from "../../../shared/api";
import { errorText } from "../format";
import { useLang, useT } from "../i18n";
import { Badge } from "./Badges";
import { TOOL_LABEL } from "./Form";

const DAYS = [7, 30, 90] as const;

export function UsageDialog({ scope, onClose }: { scope: WriteScope; onClose(): void }) {
  const t = useT();
  const [days, setDays] = useState<number>(30);
  const [report, setReport] = useState<UsageReport | null>(null);
  const [mcp, setMcp] = useState<ManagedMcpServer[]>([]);
  const [skills, setSkills] = useState<ManagedSkill[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function count() {
    setBusy(true);
    setError(null);
    try {
      const [r, m, s] = await Promise.all([window.kitroom.readUsage(days), window.kitroom.listMcp(), window.kitroom.listSkills()]);
      setReport(r);
      setMcp(m ?? []);
      setSkills(s);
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
          <h2 className="text-base font-semibold text-neutral-100">{t("usage.title")}</h2>
          <p className="mt-1 text-xs text-neutral-400">{t(scope === "project" ? "usage.introProject" : "usage.intro")}</p>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
          <div className="flex items-center gap-2 text-xs text-neutral-400">
            {t("usage.period")}
            <div className="flex rounded-md border border-neutral-800 p-0.5">
              {DAYS.map((d) => (
                <button
                  key={d}
                  className={`rounded px-2 py-0.5 ${days === d ? "bg-neutral-800 text-neutral-100" : "text-neutral-500 hover:text-neutral-300"}`}
                  onClick={() => setDays(d)}
                >
                  {t("usage.days", { n: d })}
                </button>
              ))}
            </div>
            <button className="btn-primary ml-auto" disabled={busy} onClick={count}>
              {t(busy ? "usage.counting" : report ? "usage.recount" : "usage.count")}
            </button>
          </div>
          {!report && <p className="text-xs text-neutral-500">{t("usage.privacy")}</p>}
          {report?.tools.map((u) => (
            <ToolSection key={u.tool} usage={u} days={report.days} mcp={mcp} skills={skills} />
          ))}
          {report && (
            <p className="text-xs text-neutral-500">
              {t("usage.unverified")} {report.truncated && t("usage.truncated")}
            </p>
          )}
        </div>
        <footer className="flex items-center gap-2 border-t border-neutral-800 px-5 py-3">
          {error ? <span className="mr-auto text-xs text-red-400">{error}</span> : <span className="mr-auto" />}
          <button className="btn-primary" onClick={onClose}>
            {t("action.close")}
          </button>
        </footer>
      </div>
    </div>
  );
}

function ToolSection({ usage, days, mcp, skills }: { usage: ToolUsage; days: number; mcp: ManagedMcpServer[]; skills: ManagedSkill[] }) {
  const t = useT();
  const unusedMcp = mcp.filter((s) => s.targets.includes(usage.tool) && !usage.mcp.some((e) => e.name === s.name)).map((s) => s.name);
  const unusedSkills = usage.skills
    ? skills.filter((s) => s.targets.includes(usage.tool) && !usage.skills!.some((e) => e.name === s.name)).map((s) => s.name)
    : [];
  return (
    <section className="space-y-2">
      <h3 className="flex items-baseline gap-2 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
        {TOOL_LABEL[usage.tool]}
        <span className="normal-case tracking-normal">
          {t("usage.files", { n: usage.files })}
          {usage.unreadable > 0 && ` · ${t("usage.unreadable", { n: usage.unreadable })}`}
        </span>
      </h3>
      {usage.files === 0 ? (
        <p className="text-xs text-neutral-500">{t("usage.noLogs")}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <List title={t("usage.mcp")} entries={usage.mcp} managed={new Set(mcp.map((s) => s.name))} unused={unusedMcp} days={days} />
          {usage.skills ? (
            <List title={t("usage.skills")} entries={usage.skills} managed={new Set(skills.map((s) => s.name))} unused={unusedSkills} days={days} />
          ) : (
            <div>
              <h4 className="mb-1 text-xs text-neutral-300">{t("usage.skills")}</h4>
              <p className="text-xs text-neutral-500">{t("usage.noSkillLogs")}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function List({ title, entries, managed, unused, days }: { title: string; entries: UsageEntry[]; managed: Set<string>; unused: string[]; days: number }) {
  const t = useT();
  const lang = useLang();
  return (
    <div>
      <h4 className="mb-1 text-xs text-neutral-300">{title}</h4>
      {entries.length === 0 && unused.length === 0 && <p className="text-xs text-neutral-500">{t("usage.none")}</p>}
      <ul className="divide-y divide-neutral-800 rounded border border-neutral-800">
        {entries.map((e) => (
          <li key={e.name} className="flex items-center gap-2 px-2 py-1 text-xs">
            <span className="min-w-0 truncate text-neutral-200">{e.name}</span>
            {managed.has(e.name) && <Badge className="border-neutral-700 text-neutral-400">Kitroom</Badge>}
            <span className="ml-auto shrink-0 tabular-nums text-neutral-300">{t("usage.times", { n: e.count })}</span>
            {e.last && <span className="shrink-0 text-neutral-500">{new Date(e.last).toLocaleDateString(lang)}</span>}
          </li>
        ))}
        {unused.map((name) => (
          <li key={name} className="flex items-center gap-2 px-2 py-1 text-xs">
            <span className="min-w-0 truncate text-neutral-400">{name}</span>
            <Badge className="border-amber-800 text-amber-300">{t("usage.unused", { n: days })}</Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

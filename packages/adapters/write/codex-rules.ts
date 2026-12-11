// Codex exec policy rules managed by Kitroom (#49):
//
//   ~/.kitroom/source/codex-rules.json   { "rules": [{ pattern, decision, justification? }] }
//
// Written to one file Kitroom owns: ~/.codex/rules/kitroom.rules (global) or
// .codex/rules/kitroom.rules (project, read by Codex only in trusted projects).
// Other .rules files, such as default.rules where Codex saves "always allow"
// answers, are never read or changed. Codex's sandbox and approval settings
// (default_permissions, approval_policy, sandbox_mode) are not touched either:
// rulesync's Codex permissions output replaces the sandbox profile, so it is
// not used (see CLAUDE.md, #49).
//
// Format (Codex rules documentation): Starlark `prefix_rule(pattern = [...],
// decision = "allow" | "prompt" | "forbidden", justification = "...")`. The
// pattern is an exact prefix of the command's arguments, and when several rules
// match the most restrictive decision wins.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { CODEX_RULE_DECISIONS, type CodexExecRule, type CodexRuleDecision, type ManagedPermissions } from "@kitroom/model";
import { codexPaths } from "../codex/paths";
import type { PathContext } from "../types";
import { forgePaths, writeFileAtomic } from "./store";

const MAX_RULES = 500;
const MAX_WORDS = 32;
const CONTROL = /[\u0000-\u001f\u007f]/;

export function codexRulesSourcePath(ctx: PathContext): string {
  return join(forgePaths(ctx).source, "codex-rules.json");
}

export function codexRulesFile(ctx: PathContext): string {
  return codexPaths(ctx)[ctx.project ? "project" : "global"].kitroomRules;
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** Checks and normalizes rules; throws a message the app can show. */
export function cleanRules(input: unknown): CodexExecRule[] {
  if (!Array.isArray(input)) throw new Error("rules must be a list");
  if (input.length > MAX_RULES) throw new Error(`Up to ${MAX_RULES} rules.`);
  const seen = new Set<string>();
  const out: CodexExecRule[] = [];
  for (const r of input as Partial<CodexExecRule>[]) {
    if (!r || typeof r !== "object" || !Array.isArray(r.pattern)) throw new Error("Each rule needs a command.");
    const pattern = r.pattern.map((w) => (typeof w === "string" ? w.trim() : ""));
    if (pattern.length === 0 || pattern.some((w) => !w)) throw new Error("Each rule needs a command (its first words).");
    if (pattern.length > MAX_WORDS) throw new Error(`A rule's command has at most ${MAX_WORDS} words.`);
    if (pattern.some((w) => w.length > 200 || CONTROL.test(w))) throw new Error(`"${pattern.join(" ")}": each word must be on one line.`);
    if (!(CODEX_RULE_DECISIONS as readonly string[]).includes(r.decision as string)) throw new Error(`"${pattern.join(" ")}": choose allow, prompt or forbidden.`);
    const justification = typeof r.justification === "string" ? r.justification.trim() : "";
    if (justification.length > 500 || CONTROL.test(justification)) throw new Error(`"${pattern.join(" ")}": the reason must be one line.`);
    const key = JSON.stringify(pattern);
    if (seen.has(key)) throw new Error(`"${pattern.join(" ")}" is listed twice.`);
    seen.add(key);
    out.push({ pattern, decision: r.decision as CodexRuleDecision, ...(justification ? { justification } : {}) });
  }
  return out;
}

/** Splits what the user typed into words (spaces only; quotes are not shell-parsed). */
export function patternFromText(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

export async function readCodexRules(ctx: PathContext): Promise<CodexExecRule[] | null> {
  const text = await readText(codexRulesSourcePath(ctx));
  if (text === null) return null;
  const data = JSON.parse(text) as { rules?: unknown };
  return cleanRules(data.rules ?? []);
}

export async function saveCodexRules(ctx: PathContext, rules: CodexExecRule[]): Promise<CodexExecRule[]> {
  const clean = cleanRules(rules);
  await writeFileAtomic(codexRulesSourcePath(ctx), `${JSON.stringify({ rules: clean }, null, 2)}\n`);
  return clean;
}

/** Starts managing with an empty list (kitroom.rules is Kitroom's own file; nothing to take in). */
export async function startCodexRules(ctx: PathContext): Promise<CodexExecRule[]> {
  const existing = await readCodexRules(ctx);
  return existing ?? saveCodexRules(ctx, []);
}

export async function unmanageCodexRules(ctx: PathContext): Promise<void> {
  await rm(codexRulesSourcePath(ctx), { force: true });
}

/** A Starlark string literal. JSON's escapes are valid Starlark escapes. */
const str = (s: string) => JSON.stringify(s);

/** The file Kitroom writes, or null when there are no rules. */
export function renderCodexRules(rules: CodexExecRule[]): string | null {
  if (rules.length === 0) return null;
  const lines = [
    "# Written by Kitroom. Edit these rules in Kitroom: changes made here are",
    "# replaced on the next apply. Your other .rules files are not changed.",
    "",
  ];
  for (const r of rules) {
    lines.push("prefix_rule(");
    lines.push(`    pattern = [${r.pattern.map(str).join(", ")}],`);
    lines.push(`    decision = ${str(r.decision)},`);
    if (r.justification) lines.push(`    justification = ${str(r.justification)},`);
    lines.push(")", "");
  }
  return lines.join("\n");
}

const FROM_CLAUDE: Record<keyof ManagedPermissions, CodexRuleDecision> = { allow: "allow", ask: "prompt", deny: "forbidden" };

/**
 * Codex rules for Claude Code's Bash prefix rules (`Bash(git push:*)`,
 * `Bash(git push *)`). Other rules have no exact Codex form and are skipped:
 * an exact command (`Bash(npm test)`) would become a prefix, which matches more.
 */
export function rulesFromClaude(perms: ManagedPermissions): { rules: CodexExecRule[]; skipped: string[] } {
  const rules: CodexExecRule[] = [];
  const skipped: string[] = [];
  for (const action of ["deny", "ask", "allow"] as const) {
    for (const entry of perms[action]) {
      const m = /^Bash\((.*)\)$/s.exec(entry.trim());
      if (!m) continue; // not a shell command rule
      const inner = m[1]!.trim();
      const prefix = /^(.*?)(?::\*| \*)$/s.exec(inner);
      const words = prefix ? patternFromText(prefix[1]!) : [];
      if (!prefix || words.length === 0 || words.some((w) => /[*?[\]"'`$\\]/.test(w))) {
        skipped.push(entry);
        continue;
      }
      rules.push({ pattern: words, decision: FROM_CLAUDE[action] });
    }
  }
  return { rules, skipped };
}

/** Adds rules whose command is not listed yet; a command already listed keeps its decision. */
export function mergeRules(current: CodexExecRule[], extra: CodexExecRule[]): { rules: CodexExecRule[]; added: number; kept: number } {
  const have = new Set(current.map((r) => JSON.stringify(r.pattern)));
  const rules = [...current];
  let added = 0;
  let kept = 0;
  for (const r of extra) {
    const key = JSON.stringify(r.pattern);
    if (have.has(key)) {
      kept++;
      continue;
    }
    have.add(key);
    rules.push(r);
    added++;
  }
  return { rules, added, kept };
}

/** Allow rules in `after` that `before` did not have (shown in the preview: they run without asking). */
export function newAllowRules(before: CodexExecRule[] | null, after: CodexExecRule[]): string[] {
  const old = new Set((before ?? []).filter((r) => r.decision === "allow").map((r) => JSON.stringify(r.pattern)));
  return after.filter((r) => r.decision === "allow" && !old.has(JSON.stringify(r.pattern))).map((r) => r.pattern.join(" "));
}

/** Reads back the rules of a file Kitroom wrote (for the preview's allow-rule comparison). Other text gives null. */
export function parseKitroomRules(text: string | null): CodexExecRule[] | null {
  if (text === null) return [];
  const out: CodexExecRule[] = [];
  const re = /prefix_rule\(\s*pattern = (\[[^\n]*\]),\s*decision = ("[a-z]+"),(?:\s*justification = ("(?:[^"\\]|\\.)*"),)?\s*\)/g;
  for (const m of text.matchAll(re)) {
    try {
      out.push({
        pattern: JSON.parse(m[1]!) as string[],
        decision: JSON.parse(m[2]!) as CodexRuleDecision,
        ...(m[3] ? { justification: JSON.parse(m[3]) as string } : {}),
      });
    } catch {
      return null;
    }
  }
  return out;
}

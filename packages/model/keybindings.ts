// Claude Code keybindings (~/.claude/keybindings.json), from the official docs
// (code.claude.com/docs/en/keybindings, checked 2026-12). Used for suggestions
// and checks in the app; Claude Code itself ignores unknown names.

/** Contexts and the actions documented for each (for suggestions; others are allowed). */
export const CLAUDE_KEYBINDING_ACTIONS: Record<string, readonly string[]> = {
  Global: ["app:interrupt", "app:exit", "app:redraw", "app:toggleTodos", "app:toggleTranscript", "history:search", "history:previous", "history:next", "pane:next", "pane:previous", "app:toggleReplTab", "app:diffFileListUp", "app:diffFileListDown", "app:toggleDiffNoiseFilter", "app:toggleDiffPreSession"],
  Chat: [
    "chat:cancel", "chat:clearInput", "chat:clearScreen", "chat:killAgents", "chat:cycleMode", "chat:modelPicker", "chat:fastMode", "chat:thinkingToggle",
    "chat:submit", "chat:queueSubmit", "chat:sendNow", "chat:newline", "chat:undo", "chat:externalEditor", "chat:stash", "chat:imagePaste",
    "abovePrompt:toggle", "abovePrompt:focus", "voice:pushToTalk",
  ],
  Autocomplete: ["autocomplete:accept", "autocomplete:dismiss", "autocomplete:previous", "autocomplete:next"],
  Settings: ["settings:search", "settings:retry", "settings:fixUsage", "select:accept", "confirm:no"],
  Confirmation: ["confirm:yes", "confirm:no", "confirm:previous", "confirm:next", "confirm:nextField", "confirm:toggle", "confirm:cycleMode"],
  Tabs: ["tabs:next", "tabs:previous"],
  Help: ["help:dismiss"],
  Transcript: ["transcript:toggleShowAll", "transcript:exit"],
  HistorySearch: ["historySearch:next", "historySearch:accept", "historySearch:cancel", "historySearch:execute", "historySearch:cycleScope"],
  Task: ["task:background"],
  ThemePicker: ["theme:toggleSyntaxHighlighting"],
  Attachments: ["attachments:next", "attachments:previous", "attachments:remove", "attachments:exit"],
  Footer: ["footer:next", "footer:previous", "footer:up", "footer:down", "footer:openSelected", "footer:clearSelection", "footer:close"],
  MessageSelector: ["select:next", "select:previous", "select:accept", "select:cancel"],
  DiffDialog: ["diff:dismiss", "diff:previousSource", "diff:nextSource", "diff:previousFile", "diff:nextFile", "diff:back", "scroll:pageUp", "scroll:pageDown", "scroll:fullPageUp", "scroll:fullPageDown", "scroll:top", "scroll:bottom"],
  DiffPanel: ["app:cycleDiffBase"],
  ModelPicker: ["modelPicker:decreaseEffort", "modelPicker:increaseEffort", "modelPicker:thisSessionOnly"],
  EffortSlider: ["effortSlider:decreaseEffort", "effortSlider:increaseEffort", "effortSlider:toggleUltracode", "effortSlider:thisSessionOnly"],
  Select: ["select:next", "select:previous", "select:pageUp", "select:pageDown", "select:first", "select:last", "select:accept", "select:cancel"],
  Plugin: ["plugin:toggle", "plugin:install", "plugin:favorite"],
  AbovePrompt: ["abovePrompt:next", "abovePrompt:previous", "abovePrompt:press", "abovePrompt:leave", "abovePrompt:highlightNext", "abovePrompt:highlightPrevious"],
  AbovePromptInput: [],
  AbovePromptSelect: [],
  Pane: ["pane:scrollUp", "pane:scrollDown", "pane:pageUp", "pane:pageDown", "pane:top", "pane:bottom", "pane:grow", "pane:shrink", "pane:close", "pane:next", "pane:previous"],
  PaneField: ["pane:close"],
  Agents: ["agents:switchView", "agents:togglePin", "agents:find", "agents:rename", "agents:previousGroup", "agents:nextGroup"],
  Scroll: [
    "scroll:lineUp", "scroll:lineDown", "scroll:pageUp", "scroll:pageDown", "scroll:top", "scroll:bottom", "scroll:halfPageUp", "scroll:halfPageDown",
    "scroll:fullPageUp", "scroll:fullPageDown", "selection:copy", "selection:clear", "selection:extendLeft", "selection:extendRight",
    "selection:extendUp", "selection:extendDown", "selection:extendLineStart", "selection:extendLineEnd",
  ],
};

export const CLAUDE_KEYBINDING_CONTEXTS: readonly string[] = Object.keys(CLAUDE_KEYBINDING_ACTIONS);

const MODIFIERS = new Set(["ctrl", "control", "shift", "alt", "opt", "option", "meta", "cmd", "command", "super", "win"]);
const SPECIAL_KEYS = new Set(["escape", "esc", "enter", "return", "tab", "space", "up", "down", "left", "right", "pageup", "pagedown", "home", "end", "backspace", "delete", "wheelup", "wheeldown"]);
/** Sent by the terminal as other keys, or used by Claude Code itself: cannot be rebound. */
const RESERVED = new Set(["ctrl+c", "ctrl+d", "ctrl+m", "ctrl+[", "ctrl+i", "ctrl+h"]);
const CTRL = new Set(["ctrl", "control"]);

export type KeyProblem = "empty" | "space-near-plus" | "unknown-modifier" | "unknown-key" | "reserved";

/**
 * Why Claude Code would not use this keystroke (it only logs such problems in
 * --debug), or null if it is fine. Chords are keystrokes separated by one space.
 */
export function keystrokeProblem(input: string): KeyProblem | null {
  const key = input.trim().toLowerCase();
  if (!key) return "empty";
  if (/\s\+|\+\s/.test(key)) return "space-near-plus";
  const steps = key.split(/\s+/);
  for (const step of steps) {
    const parts = step.split("+");
    const main = parts.pop()!;
    if (!main) return parts.length ? "space-near-plus" : "empty";
    if (parts.some((m) => !MODIFIERS.has(m))) return "unknown-modifier";
    if (main.length !== 1 && !SPECIAL_KEYS.has(main)) return "unknown-key";
    if (steps.length === 1 && parts.length === 1 && CTRL.has(parts[0]!) && RESERVED.has(`ctrl+${main}`)) return "reserved";
  }
  return null;
}

/** Same keystroke written differently (case, modifier aliases and order)? */
export function normalizeKeystroke(input: string): string {
  const alias: Record<string, string> = { control: "ctrl", opt: "alt", option: "alt", meta: "alt", command: "cmd", super: "cmd", win: "cmd", esc: "escape", return: "enter" };
  return input
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((step) => {
      const parts = step.split("+").map((p) => alias[p] ?? p);
      const main = parts.pop()!;
      return [...[...new Set(parts)].sort(), main].join("+");
    })
    .join(" ");
}

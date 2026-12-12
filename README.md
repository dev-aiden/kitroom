<img src="apps/desktop/build/icon.png" alt="" width="96" align="left">

# Kitroom

**One place to manage agents, skills, rules and MCP servers for your AI coding CLIs.**

Kitroom is a free, open-source desktop app (macOS · Windows · Linux). Create an agent, skill, rule or MCP server once and apply it to Claude Code and Codex CLI in each tool's own format. See everything your tools are configured with, and run the CLIs in tabs side by side.

Kitroom never calls an AI API. Each official CLI keeps running on your own subscription; your logins and tokens are never read.

![Overview of Claude Code and Codex CLI configuration](docs/images/overview.png)

## Features

- **Write once, apply to every tool** — agents, skills, top-level rules (`CLAUDE.md` / `AGENTS.md`) and MCP servers for Claude Code and Codex CLI, globally or for one project. Each item picks its own tools, and items Codex gets only in part (an agent's tool list, a rule that imports `@files`, …) are marked in the lists.
- **Claude Code settings, permissions, hooks, output styles and keybindings** — edit the model, output style, default permission mode, environment variables, the status line, your own output style files, keyboard shortcuts, the allow / ask / deny rules and the hooks in `settings.json`, with templates such as "block destructive commands", "protect secret files", "format after edits", "notify when done" and status lines for context and usage limits. Only those parts change; every other setting is kept, and hook commands are written exactly as you typed them.
- **Move old commands into skills** — Claude Code custom commands and Codex custom prompts, which both tools now replace with skills, become skills in one click. Deleting the original file is optional and undoable.
- **Catch settings that do nothing** — MCP servers whose command is not installed or whose URL is wrong, and permission rules Claude Code never reaches (an Allow rule already caught by Ask or Deny) are marked as you edit.
- **Share as a bundle** — export chosen items to one `.kitroom.json` file for a teammate or another computer (secret values become `${VAR}` references, items with tokens are left out), and import one with a per-item diff, keeping your own values unless you choose otherwise. Follow a bundle as a **standard** (from a file or a git repository) with your own settings on top, see where you differ, and send new versions back to the repository to keep your computers in sync.
- **Preview every change** — see the exact diff before anything is written, with a note on any setting a tool cannot take (e.g. an agent's tool list in Codex); originals are backed up, every apply can be undone, and the apply history shows what each one changed and can go back to any point.
- **Import what you already have** — existing agents, skills, rules and MCP servers come in unchanged, including tool-specific fields and bundled skill files; when Claude Code and Codex disagree on an item, compare both and choose which to keep, and see what only one tool has and add it to the other. Agents can use a different model per tool, and profiles switch between whole setups (work, side project, …).
- **Starter templates** — code reviewer, test writer, debugger, commit message, PR description, Playwright and Chrome DevTools MCP, permission sets, hooks, status lines, output styles and more.
- **Overview** — rules, agents, skills, commands and MCP servers of Claude Code, Codex CLI, Copilot CLI and Antigravity CLI in one place, with secrets masked, plus a table comparing what each tool supports and what Kitroom manages.
- **Terminal tabs** — run the installed CLIs and your shell inside the app.
- **Local only** — no account, no server, no telemetry. The only network request is an optional check for new versions.

| Templates | Preview before writing |
|---|---|
| ![Agent templates](docs/images/templates.png) | ![Review changes dialog with a diff](docs/images/preview.png) |

## Install

On macOS with [Homebrew](https://brew.sh):

```sh
brew install --cask dev-aiden/tap/kitroom
```

Or download the latest release for your OS from **[Releases](https://github.com/dev-aiden/kitroom/releases/latest)**:

| OS | File |
|---|---|
| macOS (Apple Silicon) | `kitroom-<version>-mac-arm64.dmg` |
| macOS (Intel) | `kitroom-<version>-mac-x64.dmg` |
| Windows 10/11 | `kitroom-<version>-win-x64.exe` |
| Linux (x64) | `kitroom-<version>-linux-x86_64.AppImage` |

The app is not code-signed yet. On macOS, if it says the app "is damaged", run `xattr -cr "/Applications/Kitroom.app"` once; on Windows choose **More info → Run anyway**. Details: [user guide](docs/usage.md#2-install).

## Getting started

1. Open **Agents**, **Skills**, **Rules**, **MCP** and **Claude settings** and import what you already use.
2. Pick a template or create something new, then **Preview & apply**.
3. Open a **Terminal** tab with Claude Code or Codex and use it.

Full guide: **[English](docs/usage.md)** · **[한국어](docs/ko/사용법.md)**

## Supported tools

| Tool | View | Write |
|---|---|---|
| Claude Code | ✅ | ✅ agents, skills, rules, MCP, settings, permissions, hooks |
| Codex CLI | ✅ | ✅ agents, skills, rules, MCP |
| GitHub Copilot CLI | ✅ | — |
| Antigravity CLI | ✅ | — |

## Privacy and safety

- No AI API calls, no API key field.
- CLI login, token and auth files are never read, copied or sent.
- Every write shows a diff first and is backed up to `~/.kitroom/backups/`; undo is always available.
- Files Kitroom wrote that were changed outside Kitroom are reported before the next apply, so you can keep the outside version instead.
- Secrets in MCP settings and in Claude Code `settings.json` (`env`, hook headers and similar values) are masked in the UI.
- The preview warns when a token in a well-known format (GitHub, Anthropic, AWS, …) would be written into a file, and, in a project, when a `.env` file is not in `.gitignore`.
- Before applying hooks, the preview lists every command Claude Code will run on its own.
- Network: only `GET https://api.github.com/repos/dev-aiden/kitroom/releases/latest` on launch, which can be turned off in Settings.

Found a security problem? See [SECURITY.md](SECURITY.md).

## Development

Requires Node.js 22+.

```sh
npm install
npm run dev         # start the desktop app in dev mode
npm test            # unit tests (temp-dir fixtures, gallery checks)
npm run typecheck
npm run scan        # read-only: list config files of the four CLIs on this machine
npm run smoke       # build and check that the app starts
```

Package an installer: `npm run dist:mac | dist:win | dist:linux -w @kitroom/desktop`.

Project layout:

- `apps/desktop` — Electron app (main process, preload, React renderer)
- `packages/model` — shared data model for agents, skills, rules and MCP servers
- `packages/adapters` — per-tool readers and the write pipeline (uses [rulesync](https://github.com/dyoshikawa/rulesync) in an isolated process)
- `gallery/` — starter templates ([format](gallery/README.md); contributions welcome)

## License

[MIT](LICENSE)

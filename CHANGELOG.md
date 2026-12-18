# Changelog

## [Unreleased]

### Added
- **Plugins** in Claude settings: installed Claude Code plugins with where they are installed, whether they are on and what they contain (names only), and the added marketplaces, read with `claude plugin list --json` (#5). Turn plugins on or off, remove or install them through Claude Code's own `claude plugin` command, after a confirm that shows the command and the settings file it changes. Kitroom backs that file up first and lists each change with an undo that runs the opposite command (#6).
- Marketplaces in Claude settings → Plugins: add one (`owner/repo`, a URL or a folder), update it or remove it through `claude plugin marketplace`, after a confirm. Removing lists the plugins Claude Code uninstalls with it and has no undo; undoing an add removes it again while none of its plugins is installed (#7).
- **Where used…** on the Apply to bar: pick a project to see every skill, agent and MCP server each tool has there, with where it comes from (global, project, local or a Claude Code plugin), or pick an item to see every place it is (#8, #9). Read from the tools' own files, names only.
- **Off in this project** in Claude settings (this project scope): uncheck skills and the project's `.mcp.json` servers to turn them off in this project for you only. Kitroom writes Claude Code's own `skillOverrides` and `disabledMcpjsonServers` into `.claude/settings.local.json` on apply, leaving the file's other keys alone (#10).
- The preview and the bar after an apply say how already open Claude Code sessions pick each change up, from Claude Code's docs: skills, subagents and settings by themselves, `CLAUDE.md` after `/clear` or `/compact`, model and effort level with `/model` or `/effort`, `.mcp.json` servers in a new session. What the docs don't say is shown as not confirmed. Kitroom does not touch running sessions (#13).
- Sync your own computers through git: a standard followed from git now has **Send to the repository…** under Propose to the standard. Kitroom shows the new version as a diff and, when you confirm, pushes it as one commit with your own git and sign-in, then follows it. Never forced: if another computer sent a version first, it is refused until you check for a new version.

## [0.5.0]

### Added
- Codex **command rules** in Codex settings: which commands Codex may run outside its sandbox without asking, only after asking, or never (`prefix_rule`), written to one file of Kitroom's own, `rules/kitroom.rules`. `Add from Claude Code permissions` converts `Bash(cmd:*)` rules; exact commands are left out because a Codex rule matches a prefix. Other rules files and the sandbox and approval settings are not changed; new allow rules are listed in the preview (#49).
- Codex **hooks** in Codex settings: the `hooks` of Codex's `hooks.json`, imported and written exactly as written, with `Add from Claude Code hooks`. Other keys and handler types are kept; new commands are listed in the preview, and Codex runs them after you trust them with `/hooks` (#50).
- **Propose to the standard** in `Standard…`: tick items you changed or only you have, and save the standard as a new version with them in it (secrets as `${VAR}` references), to propose through your team's review such as a pull request (#32).
- **Usage…** on the Apply to bar: how often Claude Code and Codex used each MCP server and skill in the last 7, 30 or 90 days, counted on request from their session logs on this computer (names, counts and dates only), with Kitroom's unused items marked (#46).
- Docs: how to keep your own computers in sync with a private repository followed as your standard (#29), and review notes for the remaining sub-issues (`docs/ko/subissues-review.md`; #49, #50, #32, #46, #47, #48).
- Standard from git: **From git…** in `Standard…` takes the bundle from a repository (branch or tag optional) with your own `git` and its usual sign-in, and `Check for update` fetches it again on demand. Kitroom never reads or keeps a password and fetches nothing on its own (#28).
- Differences from the standard: `Standard…` lists each item of the standard as changed here, missing, missing some values or the same, with a side-by-side comparison (values hidden) and the items that are only yours (#31).
- Follow a standard: `Standard…` adopts a settings bundle (for example your team's) as the base of the current scope with your own settings on top. A new version updates the items you left alone, keeps the ones you changed or removed, and only adds values to permissions, hooks and other merged settings. Agents, Skills and MCP lists mark items as **Standard** or **Changed** (#30).
- MCP secrets in one place: `${VAR}` references are shown as written, and Codex gets them in the shape it reads from the environment (`NAME=${NAME}` env → `env_vars`, alongside the existing `bearer_token_env_var` / `env_http_headers` for headers). `Move secrets to one place` moves a server's env and header values to `~/.kitroom/secrets.env` (user-only) and writes references instead; load that file from your shell profile. Kitroom's terminal passes the values to the CLIs it starts. Codex notes now also cover env references under another name, and `${VAR}` in arguments or the URL (#40).
- **Codex settings** tab (shown when Codex is detected): the default `model` in Codex's `config.toml`. Only that one line changes; profiles, approval and sandbox settings, MCP servers and comments stay as they are (#17).
- General settings: **Subagent model** (`env.CLAUDE_CODE_SUBAGENT_MODEL`), used by agents that set no model of their own. Variables that only name a model are no longer hidden (#17).
- Agent model suggestions: for a clearly read-only agent with no model, Kitroom suggests `haiku` for lookups and summaries or `opus` for security and architecture audits, by fixed rules. New **Codebase explorer** template; agent templates show their recommended model (#16, #18).
- **Profiles…** on the Apply to bar: save Kitroom's lists of the current scope under a name (Work, Side project, …) and switch in one step. The lists before a switch are kept as "Before switching". Tools change on the next apply: items the profile does not have are removed then, with preview and undo. Profiles stay on this computer with secrets as they are, in user-only files.

## [0.4.0]

### Added
- Apply history → **All…**: every apply of the scope, newest first, with what each one changed per file (masked like the preview), `Undo`, and **Back to right after this**, which undoes every later apply newest first. New applies keep a copy of what they wrote so the diff stays available.
- Agents: **Codex model** and **Codex reasoning effort** fields (shown when Codex is ticked), so one agent can use a Claude model in Claude Code and its own model and effort in Codex. Imported Codex `model` values move into the field; an agent with a Codex model no longer gets the "model" note for Codex.
- **Tool differences…** on the Apply to bar: how many agents, skills, rules and MCP servers Claude Code and Codex each end up with in the current scope, and the items only one has. `Add to …` adds the other tool (importing the item first if Kitroom does not manage it yet; for MCP, all servers). The tools change on the next apply.
- Import conflicts: when Claude Code and Codex had the same agent, skill, rule or MCP server with different content, a bar above the list offers **Compare and choose…** until the first apply. See both versions as a diff and keep either one per item (Claude Code's was always used before). MCP values stay hidden.

## [0.3.0]

### Added
- Settings bundles: `Export bundle…` saves chosen agents, skills, rules, MCP servers, permissions, hooks, general settings, output styles and keybindings of the current scope in one `.kitroom.json` file. Secret values become `${VAR}` references (listed in the bundle), and items that still contain a token cannot be exported.
- Settings bundles: `Import bundle…` brings a bundle into the current scope. Each item shows whether it is new, adds to, differs from or matches yours, with a diff; you choose what to import and whether the bundle replaces yours, and type the secret values it left out. Kinds Kitroom does not manage yet are imported from your tools first, so the bundle adds to them. Only Kitroom's lists change; the tools change on the next apply.
- Overview → **Compare tools**: a table of what each tool supports (rules, agents, skills, commands, MCP, hooks, permissions, output styles, keybindings) and what Kitroom does with it, with notes where tools differ. Unchecked cells say "Not checked" rather than guessing.
- Lists show which items Codex gets only in part: an amber **Codex · check** chip (hover for details) on agents, skills and MCP servers, and a note under **Apply to** in the form and on Rules. A plain **Codex CLI** chip means the item carries over as it is. Rules now also flag `@path` imports (Codex has no imports) and text past the 32 KB Codex reads by default, in the lists and in the preview.
- Claude settings → Keybindings: Claude Code's keyboard shortcuts (`~/.claude/keybindings.json`, global only). Change, add (e.g. `command:compact`) or turn off keys, with checks for mistakes Claude Code silently ignores (unknown modifier, space next to `+`, keys that cannot be changed, duplicates). Templates: edit the prompt in your editor (Ctrl+E), turn off Ctrl+S, shortcuts for `/compact` and `/clear`.
- MCP: servers your tools cannot start are marked — a stdio command not on PATH, a command file that does not exist, or a URL that is not http(s). Nothing is run to check.
- Claude settings → Permissions: rules that never take effect are struck through with the reason — a rule Claude Code never reaches because an earlier list (Deny, then Ask, then Allow) already matches it, or one a broader rule in the same list already covers.
- Preview: warns when a file would get a token in a well-known format (GitHub, Anthropic, OpenAI, AWS, Slack, Google, GitLab, Stripe, npm, private keys), showing only the kind and the file. Global `settings.json` and `config.toml` are skipped because they hold MCP and env secrets on purpose.
- Preview (project): warns about root `.env` files that `.gitignore` does not ignore, and the project MCP secret warning now also covers secret-looking arguments and URL query values.

### Changed
- Rules: unticking a tool in **Apply to** now removes the `CLAUDE.md` / `AGENTS.md` Kitroom wrote for it on the next apply, so that tool stops reading the rules — as agents, skills and MCP servers already did. A file edited since is kept; backup and undo as usual.

## [0.2.0]

### Added
- **Claude settings tab** (shown when Claude Code is detected), for global and project scope:
  - General: model, effort, output style, default permission mode, extra folders, environment variables and the status line in `settings.json`. Environment variable values are masked; a masked value keeps the stored secret. The preview warns when the mode skips permission prompts or when env values go into a shared project file.
  - Status line templates: model and context usage, model / folder / git branch, subscription usage limits.
  - Permissions: Claude Code's allow / ask / deny rules, imported from your current settings, with templates (block destructive commands, protect secret files, ask before pushing, allow read-only git).
  - Hooks: Claude Code hooks (PreToolUse, PostToolUse, Stop, …), imported and written exactly as typed. Only command hooks are editable; other kinds are kept. Templates: Prettier formatting, block `rm -rf`, notify when done (macOS / Linux).
  - Output styles: Claude Code output style files (`~/.claude/output-styles`, `.claude/output-styles`), imported and written exactly as they are, with templates (Plain language, Review only, Writing partner).
  - Only the parts Kitroom manages change; every other setting in `settings.json` is kept, formatting included.
- Move old commands into skills: Claude Code custom commands (`~/.claude/commands`, `.claude/commands`) and Codex custom prompts (`~/.codex/prompts`) are listed under My skills and can become Kitroom skills. Deleting the original file is optional and happens on the next apply, with backup and undo.
- Skill fields "Only when called by name" (`disable-model-invocation`; Codex: `allow_implicit_invocation: false`) and "Argument hint" (`argument-hint`, Claude Code).
- Files changed outside Kitroom: when a file Kitroom wrote is edited by you or by the tool, Kitroom says so before the next apply. See the difference, or keep the outside version as Kitroom's (agents, skills, rules, output styles, Claude settings). For shared files only the part Kitroom manages counts.
- The preview lists commands Claude Code will run on its own (new or changed hooks and status line), and settings Codex does not get when an item goes to both tools (an agent's tool list and model, Claude-only skill fields, MCP over SSE, headers mixing `${VAR}` with text).
- Overview shows commands and prompts for Claude Code and Codex.

### Changed
- The preview now says "changed outside Kitroom since the last apply" for such files, instead of "not created by Kitroom".

## [0.1.2]

### Added
- Install and update on macOS with Homebrew: `brew install --cask dev-aiden/tap/kitroom`.
- Copilot CLI: personal instructions (`~/.copilot/instructions/`), project `.mcp.json` and `.github/copilot/settings.local.json`.
- Antigravity CLI: all four global rule files (`GEMINI.md` / `AGENTS.md` in `~/.gemini` and `~/.gemini/config`), skills in `~/.gemini/config/skills` and `~/.gemini/skills`, project `.agents/AGENTS.md` / `.agents/GEMINI.md`, and the CLI settings file.

### Changed
- Copilot CLI, Antigravity CLI and Codex agent locations are now checked against each tool's official docs, so the "unverified path" badge is gone.
- Never read: Copilot `providers.json` (stores API keys in plain text) and Antigravity `mcp_oauth_tokens.json`.

## [0.1.1]

### Changed
- Renamed from **Agent Forge** to **Kitroom**; the repository moved to `github.com/dev-aiden/kitroom`.
- New app icon: a kit case holding agents, skills, rules and MCP servers.
- On first launch, the app folder `~/.agent-forge` is moved to `~/.kitroom`, so agents, skills, settings and undo history carry over.

If you installed Agent Forge 0.1.0, it will not tell you about this release: download Kitroom from the release page and delete the old "Agent Forge" app.

## [0.1.0]

First public release.

### Added
- Create agents, skills, top-level rules (`CLAUDE.md` / `AGENTS.md`) and MCP servers once and apply them to Claude Code and Codex CLI, globally or for one project.
- Preview every change as a diff before writing; originals are backed up to `~/.kitroom/backups/` and every apply can be undone.
- Import existing agents, skills, rules and MCP servers, keeping tool-specific fields and bundled skill files.
- Starter templates: 6 agents, 4 skills, 4 rule sections, 3 MCP servers.
- Overview of Claude Code, Codex CLI, Copilot CLI and Antigravity CLI configuration with secrets masked (Copilot and Antigravity are view-only).
- Terminal tabs for the installed CLIs and your shell (search, links, font size, run again).
- Korean and English UI, light and dark themes.
- Optional check for new versions on launch (GitHub releases only; can be turned off).
- Installers for macOS (Apple Silicon and Intel), Windows and Linux. Not code-signed yet.

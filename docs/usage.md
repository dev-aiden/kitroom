# Kitroom user guide

Kitroom is a free, open-source desktop app (macOS · Windows · Linux) for creating **agents, skills, rules and MCP servers** for AI coding CLIs such as Claude Code and Codex CLI in one place, and applying them to several tools at once.

- Write a "code reviewer" agent once; Kitroom writes it in each selected tool's format.
- See every rule, agent, skill and MCP server your tools currently use, in one overview.
- Run the installed CLIs side by side in terminal tabs inside the app.

> 한국어: [docs/ko/사용법.md](ko/사용법.md)

## Contents

1. [Requirements](#1-requirements)
2. [Install](#2-install)
3. [Get started in 5 minutes](#3-get-started-in-5-minutes)
4. [The window](#4-the-window)
5. [The basic flow](#5-the-basic-flow-save--preview--apply--undo)
6. [Screens](#6-screens)
7. [What is supported](#7-what-is-supported)
8. [When something goes wrong](#8-when-something-goes-wrong)
9. [Known limitations](#9-known-limitations)
10. [Questions and ideas](#10-questions-and-ideas)

### Safety

| Concern | What actually happens |
|---|---|
| Does it use my AI subscription or API key? | **No.** The app never calls an AI API and has no API key field. Each CLI keeps running on your own subscription. |
| Does it take my login? | **No.** CLI login, token and auth files are never read or copied. |
| Does it send anything over the internet? | **No.** The only network request is the "check for new versions" lookup (asks GitHub for the latest version number), which you can turn off in Settings. No accounts, no servers, no usage statistics. |
| What if it breaks my config? | Before writing, it shows **exactly what will change**, backs up the originals, and lets you **undo** at any time. |
| What if I edit a file after previewing? | Applying re-checks every file and **refuses** if anything changed since the preview. Undo never overwrites files you edited yourself. |
| What if I paste a token by mistake? | The preview warns when a file would get a token in a well-known format (GitHub, Anthropic, OpenAI, AWS, Slack, Google, GitLab, Stripe, npm, private keys), naming only the kind and the file. In a project it also warns about MCP values written as-is (env, headers, secret-looking arguments and URL queries) and about root `.env` files that `.gitignore` does not ignore. |

---

## 1. Requirements

- macOS (Apple Silicon or Intel), Windows 10/11 (64-bit) or Linux (x64)
- At least one AI coding CLI installed and signed in (the app opens without one, but there is little to see):
  - **Claude Code** (`claude`)
  - **Codex CLI** (`codex`)
  - GitHub Copilot CLI (`copilot`), Antigravity CLI (`agy`) — view only (see section 7)
- MCP templates need Node.js (`npx`).

---

## 2. Install

Download the file for your OS from [GitHub Releases](https://github.com/dev-aiden/kitroom/releases/latest).

| OS | File |
|---|---|
| macOS (Apple Silicon, M1 or later) | `kitroom-<version>-mac-arm64.dmg` |
| macOS (Intel) | `kitroom-<version>-mac-x64.dmg` |
| Windows | `kitroom-<version>-win-x64.exe` |
| Linux | `kitroom-<version>-linux-x86_64.AppImage` |

> The app is not code-signed yet, so **your OS warns you the first time you open it.** Here is how to get past it.

### macOS

**With Homebrew** (installs and updates in one command):

```bash
brew install --cask dev-aiden/tap/kitroom   # install
brew upgrade --cask kitroom                 # update later
```

The warning in step 2 below can still appear, because the app is not code-signed yet.

**Without Homebrew:**

1. Open the `.dmg` and drag **Kitroom** into `Applications`.
2. If macOS says the app **"is damaged and can't be opened"** or comes from an **unidentified developer**, run this once in Terminal:
   ```bash
   xattr -cr "/Applications/Kitroom.app"
   ```
   Then open it again. (This removes the "downloaded from the internet" quarantine flag.)
3. Or use **Open Anyway** at the bottom of `System Settings → Privacy & Security`.

> Not sure which Mac you have? ` menu → About This Mac`: "Apple M…" means arm64, "Intel" means x64.

### Windows

1. Run the `.exe`.
2. If **"Windows protected your PC"** appears, click **More info → Run anyway**.
3. Choose a folder and install.

### Linux

```bash
chmod +x kitroom-*.AppImage
./kitroom-*.AppImage
```

---

## 3. Get started in 5 minutes

If you already use Claude Code or Codex:

1. Check what you have in **Overview**.
2. Click **Agents → `Import`**, **Skills → `Import`**, **Rules → `Start with my current rules`** and **MCP → `Import my current servers`**. What you already use now appears in the app.
3. Click `Preview & apply` on any of those screens. **"Everything is already up to date"** means you are ready. (Importing alone never changes your tool files.)
4. On Agents: **`Templates` → Code reviewer → `Use this template`** → `Create agent` → `Preview & apply` → `Apply 2 change(s)`.
5. Open **Terminal → `+ Claude Code`** and type `/agents`: `code-reviewer` is there. Codex can use the same agent.
6. Changed your mind? **Apply history → `Undo`** at the bottom left.

New to these tools? Skip step 2 and start from a template.

---

## 4. The window

```
Kitroom [Overview|Agents|Skills|Rules|MCP|Claude settings|Terminal]  Project: None (global only) [Choose…]   ● Read  [Refresh] [Settings]
```

| Menu | What it does |
|---|---|
| **Overview** | Shows each tool's current rules, agents, skills and MCP servers, and a table comparing what each tool supports. Read-only. |
| **Agents** | Create agents (subagents) and apply them to Claude Code and Codex. |
| **Skills** | Create skills (`SKILL.md`) and apply them. |
| **Rules** | Edit the top-level instructions every tool reads (`CLAUDE.md`, `AGENTS.md`) in one place. |
| **MCP** | Manage one MCP server list and apply it. |
| **Claude settings** | Claude Code `settings.json`: general settings (model, output style, permission mode, env, …), permission rules, hooks, output style files, keybindings and plugins. Shown when Claude Code is detected. |
| **Codex settings** | Codex's default model (`config.toml`), command rules and hooks. Shown when Codex is detected. |
| **Terminal** | Run installed AI CLIs or your shell in tabs. |
| **Project [Choose…]** | Pick a project folder to also see its settings and to write to that project only. |
| **Settings** | Language, theme, which tools to show, and the new-version check. |

The green dot (●) means config files are **being watched**: changes made elsewhere show up automatically.

---

## 5. The basic flow: save → preview → apply → undo

Agents, Skills, Rules and MCP all work the same way.

1. **Save** — fill in the form and click `Create agent` (or `Save changes`).
   This only saves inside Kitroom (`~/.kitroom`). **Your tool configs are unchanged.**
2. **Preview & apply** — the button at the top right opens a review window:
   - which files will be `created` / `modified` / `deleted`;
   - the exact lines that change in each file (green = added, red = removed);
   - warnings to read first (yellow). For example, settings Codex does not get when an item goes to both tools: an agent's tool list (in Codex the agent can use every tool) and model, Claude-only skill fields such as `allowed-tools`, MCP servers over SSE, headers that mix `${VAR}` with other text (Codex sends them as written), and rule lines that import another file (`@docs/style.md`; Codex has no imports) or rules longer than the 32 KB Codex reads by default.
     The same check runs on the lists: an item Codex gets only in part shows an amber **Codex · check** chip instead of **Codex CLI** (hover for the details), and its form lists what to check. A plain **Codex CLI** chip means the item carries over as it is.
3. **Apply N change(s)** — when it looks right. Originals are backed up before anything is written.
   - Under the list, **Open Claude Code sessions** says how a session that is already running picks each change up, from Claude Code's own docs: skills, subagents and settings files by themselves; `CLAUDE.md` after `/clear` or `/compact`; the model and effort level with `/model` and `/effort` or a new session; `.mcp.json` servers only in a new session. Where the docs don't say (global MCP servers, output styles, keyboard shortcuts), it says so; start a new session to be sure. The same lines stay in the bar after the apply. Kitroom never reaches into a running session.
4. **Undo** — `Apply history` at the bottom left; `Undo` restores everything from that apply.
   - `All…` opens every apply of this scope, newest first. Open one to see what it changed in each file (secrets masked as in the preview). `Back to right after this` undoes every later apply, newest first; files you edited since are kept.
   - Undo restores the tool files only. Kitroom's own lists stay, so the next preview offers those changes again.

> Secrets (tokens, passwords, …) are always shown as `••••` on screen and in the preview.

### Files changed outside Kitroom

If you (or a tool itself) edit a file Kitroom wrote, a yellow bar appears on the editing screens: "N files Kitroom wrote were changed outside Kitroom". Applying would put Kitroom's version back, so decide first:

- `Show files` lists them (changed or deleted). `See the difference` opens the preview; those files are marked there.
- `Keep this version` makes the file's current content Kitroom's version of that agent, skill, rule, output style or Claude settings. The other tool gets it on the next apply. If both the Claude Code and the Codex copy changed, keep the one you want; the other is replaced on the next apply.
- Otherwise the next apply replaces the edit. The edited file is backed up first, so undo brings it back.
- For `settings.json`, `config.toml` and `.mcp.json` only the part Kitroom manages counts (Claude Code saving your theme is not reported). MCP files cannot be kept this way: edit the server in Kitroom, or use `Import` on the MCP screen.

### Where to apply: global or this project

The **Apply to** bar above Agents, Skills, Rules and MCP chooses the target.

| Choice | Writes to | Use it for |
|---|---|---|
| **Global (~)** | Your user config: `~/.claude`, `~/.codex`, … | Things you want in every folder |
| **This project** | The selected project folder (`.claude/`, `.codex/`, `.agents/`, `CLAUDE.md`, `AGENTS.md`, `.mcp.json`) | Things for that project only |

- `This project` is available after choosing a folder with **Project [Choose…]**.
- Global and project items are **separate lists**.
- Project originals stay on your computer (`~/.kitroom/projects/`); only the files the tools read are written into the project.

### Profiles (work / side project / experiments)

`Profiles…` on the **Apply to** bar saves Kitroom's lists of the current scope (agents, skills, rules, MCP servers, Claude settings) under a name and switches between them in one step.

1. Type a name and `Save current as profile`. Saving under an existing name replaces it; `Save changes` updates the profile in use.
2. `Switch` replaces Kitroom's lists with the profile's. The current lists are saved first as **Before switching**, so `Switch back` takes it back.
3. `Preview & apply` then writes it to your tools: items the profile does not have are removed (backed up, undoable). A kind the profile does not manage at all (for example no MCP servers saved) is left alone in your tools.

Profiles stay on this computer under `~/.kitroom` and keep secret values as they are, in user-only files. To share settings, use a bundle instead.

### Differences between Claude Code and Codex

`Tool differences…` on the **Apply to** bar shows, for the current scope, how many agents, skills, rules and MCP servers each tool will have after the next apply (Kitroom's items by their **Apply to** tools, plus the tools' own files Kitroom does not manage), and the items only one tool has.

- `Add to Codex CLI` / `Add to Claude Code` adds the other tool to that item; `Add all N` does the whole kind.
- An item marked **not in Kitroom yet** is imported first (for MCP, every server is imported so applying does not drop any). Items that cannot be imported say why (for example, no description).
- Only Kitroom's lists change. `Preview & apply` then writes the files, with backup and undo.

### See where items are used

`Where used…` on the **Apply to** bar shows skills, agents and MCP servers as each tool sees them. It reads the tools' own files, so items added outside Kitroom are included. Only names and where they come from are shown.

- **By project**: pick a project to see everything each tool has there: global, project and local items, and the skills, agents and MCP servers of Claude Code plugins that are on there. Items Kitroom manages are marked **Kitroom**, and MCP servers turned off are marked **off**. When one tool gets the same name from two places, both are listed and marked; which one the tool uses is not shown.
- **By item**: pick a kind and a name to see every place a tool has it: global, and each project. Plugins are not included here.
- The projects are the ones Kitroom keeps lists for (any project you have opened in **this project** scope) that still exist, plus the open one.

### See which MCP servers and skills are used

`Usage…` on the **Apply to** bar counts how often Claude Code and Codex used each MCP server and skill in the last 7, 30 or 90 days (in **this project** scope, only sessions started in the project). Press `Count`; nothing is read before that.

- Counts come from the tools' own session logs on this computer (Claude Code `~/.claude/projects`, Codex `~/.codex/sessions`). Kitroom keeps only the names, how often and when, and forgets them when you close the window. Conversations, arguments and sign-in files are not read or kept.
- Kitroom's MCP servers and skills for a tool that it never used in the period are marked **not used in N days**, so you can drop what you do not need.
- Codex logs do not show skill use, so only its MCP servers are counted.
- Neither tool documents its log format. After an update some uses may be missed; files Kitroom cannot read are counted as **not readable**, not as unused.

### Share settings as a bundle

`Export bundle…` at the right of the **Apply to** bar saves chosen items of the current scope (global or this project) in one `.kitroom.json` file, for a teammate or another computer.

1. Give the bundle a name (and a description if you like).
2. Tick the items: agents, skills (with their files), rules, MCP servers, permissions, hooks, general settings, output styles and keybindings. Everything that can be exported is ticked.
3. `Save … item(s)…` and choose where to save.

Secrets stay on your computer:
- Values that hold secrets become `${VAR}` references, and the dialog shows which: MCP environment variables, headers, secret-looking arguments (`--api-key=…`) and URL query values; environment variables in Claude general settings; hook environment variables, headers and secret-looking fields. Whoever imports the bundle fills them in.
- An item that still contains a token in a well-known format (GitHub, Anthropic, AWS, …), for example in an agent's instructions or a hook command, cannot be ticked. Remove the token from the item first.
- The finished file is checked once more and not saved if a token is found.

To import a bundle someone shared, click `Import bundle…` in the same bar and choose the file. It goes into the current scope:

1. Each item shows **New**, **Adds** (permissions, hooks, general settings and keybindings are merged into yours), **Differs** or **Already the same**. `Show changes` shows the difference.
2. Untick what you do not want. For an item that **Differs**, tick `Replace mine with the bundle's` (or, for merged items, `Where both set a value, use the bundle's`); otherwise yours is kept.
3. Type the values the sender left out (shown as `${VAR}`), or leave them empty to keep the reference and set the environment variable yourself.
4. `Import … item(s)`.

- Importing changes only Kitroom's lists. Your tools change with the next `Preview & apply`, with the usual diff, backup and undo.
- If Kitroom does not manage MCP servers, permissions, hooks, general settings, keybindings or the rule yet, what your tools use now is imported first, so the bundle adds to it instead of replacing it.
- The dialog lists commands Claude Code would run on its own (hooks, the status line). Import only bundles from people you trust.
- A bundle can only contain Kitroom's own items; files with other paths are refused. Keybindings can only be imported globally.

### Follow a standard (team base + your own settings)

`Standard…` on the **Apply to** bar lets the current scope follow a bundle as its base, such as the one your team shares on its wiki or git, while your own settings stay on top. Kitroom does not enforce anything: you choose the file, and choose it again when there is a new version, or point it at a git repository and check for a new version yourself.

1. `Choose bundle file…` (or `Update from file…` later) opens the bundle in the import dialog, titled **Follow … as your standard**, with the choices already made:
   - an item you do not have is added; an item the previous version had and you removed stays removed;
   - an item you left as the previous version had it follows the new version; an item you changed stays yours;
   - permissions, hooks, general settings and keybindings only gain the standard's new values; where both set a value, yours wins.
2. Change any choice if you like, then `Follow`. Values you filled in for the standard's `${VAR}` references in MCP servers are kept when a server follows a new version.
3. `Preview & apply` writes the result to your tools, as for any import.

`Standard…` also shows **Differences from the standard** for the current scope, on this computer only: each item of the standard is **Changed here**, **Not here**, **Missing values** (permissions, hooks and other merged settings lacking some of the standard's values) or **Same**, with `Compare` to see your version against the standard's (secret values hidden), and the items that are only yours. To take the standard's version of an item, choose the file again with `Update from file…` and tick its replace option.

**From git…** takes the bundle file from a git repository instead: the repository (`https://…`, `ssh://…`, `git@host:team/repo.git` or a folder on this computer), the bundle file's path in it, and a branch or tag if not the default. Kitroom runs your own `git` to fetch that one file and deletes the copy; signing in to the repository is your usual git setup (credential helper, SSH key), and Kitroom never reads or keeps a password. Leave the user name and password out of the address. The standard then remembers the repository, and `Check for update` fetches it again: either "up to date" or the import dialog for the new version, with the same choices as above. Nothing is fetched until you press a button.

**Propose to the standard** (in the same window) lists the items you changed and the items only you have. Tick the ones you want in the standard and `Save proposal…`: Kitroom saves the standard as a new version with those items in it (yours replace the standard's, new ones are added; secrets become `${VAR}` references, and nothing else of yours gets in). Propose that file through your team's usual review, for example a pull request that replaces the bundle file in the standard's repository. Kitroom sends nothing.

To keep your own computers in sync, use a private repository as your own standard. Follow it with `From git…` on each computer. When you change something on one of them, open `Standard…`, tick the changed items under **Propose to the standard** and press `Send to the repository…`: Kitroom shows the new version as a diff and, when you confirm, pushes it as one commit with your own git and sign-in. On the other computers, `Check for update`. Nothing is forced: if another computer sent a version first, Kitroom refuses and asks you to check for a new version first. Sending needs a branch (not a tag) and a git name and email. Items you left alone there follow the new version, items you changed there stay and show under the differences, and secrets stay out of the repository (they become `${VAR}` references; values you filled in are kept).

The Agents, Skills and MCP lists then mark items from the standard: **Standard** (as the standard has it) or **Changed** (you changed it here). `Stop following` keeps every item as it is and only removes the marks. The standard is kept under `~/.kitroom` (user-only). Nothing is deleted when a new version drops an item.

---

## 6. Screens

### 6-1. Overview

- Pick a tool tab (Claude Code, Codex CLI, …) to see its **rules / agents / skills / commands / MCP servers**. Commands are Claude Code custom commands (`commands/*.md`) and Codex custom prompts (`~/.codex/prompts/*.md`); see [Move old commands into skills](#move-old-commands-into-skills).
- Click an item to see its content and file location.
- Badges:
  - `global` / `project` / `local` — the scope of the setting;
  - `unverified path` — a location not confirmed by the tool's official documentation (at the moment only `~/.claude/commands`: the docs name only the project folder `.claude/commands`);
  - `claude.ai` — skills synced from claude.ai (never touched by the app).
- Type in the filter box to search by name or description.
- **Compare tools** (right end of the tool tabs) shows, for each feature (rules, agents, skills, commands, MCP, hooks, permissions, output styles, keybindings, plugins), whether each shown tool supports it (`Supported` / `Partly` / `Not checked`) and what Kitroom does with it (writes it, moves it into skills, or only shows it here), with a note where tools differ. `Not checked` means Kitroom has not looked, not that the tool lacks it.

### 6-2. Start from a template

`Templates` above the list (or `Start from a template` when the list is empty) offers ready-made examples.

| Screen | Templates |
|---|---|
| Agents | Code reviewer, Test writer, Debugger, Security reviewer, Refactorer, Docs writer, Codebase explorer |
| Skills | Commit message, Pull request description, Changelog entry, Explain code |
| Rules (`Add section`) | Reply in Korean, Small focused commits, Verify before saying done, Ask before risky commands |
| MCP | Playwright (browser), Context7 (library docs), Memory |

- A template **only fills in the form**. You still save and apply yourself.
- Instructions are in English (models follow them most reliably). Edit them freely.
- If the name is taken, a number is added (`code-reviewer-2`).
- Some agent templates come with a recommended model, shown in the list (Codebase explorer: `haiku`, Security reviewer: `opus`). Clear the field to use your default model.
- Rule sections are **appended** to your rules, never replacing them, and are not added twice.
- MCP templates need Node.js; the first run downloads the package.

### 6-3. Agents

> **If Claude Code or Codex already has agents, click `Import` first.** Creating an agent with the same name as one the app does not know about causes a conflict when applying.
> - Imported agents appear in the list and can be edited and applied from then on.
> - Right after importing, `Preview & apply` should say "Everything is already up to date". If it shows changes, please [open an issue](https://github.com/dev-aiden/kitroom/issues).
> - Settings the form does not show (Claude Code `color`, `permissionMode`; Codex `model`, `sandbox_mode`, …) appear under "Other settings" and are kept when you save.
> - If both tools have the same name with different content, Claude Code's version is imported and you are told. Until the first apply, a bar above the list offers `Compare and choose…`: see both versions as a diff and pick the one to keep, per item (agents, skills, rules, MCP servers; MCP values stay hidden).
> - Agents whose file name differs from their `name` are not imported (applying would create a duplicate). Rename the file to match, then import again.

1. Click `New` (or pick from `Templates`).
2. Fill in:
   - **Name**: letters, digits, `-`, `_` (e.g. `code-reviewer`). Used as the file name.
   - **Description**: *when* the tool should use this agent.
   - **Apply to**: Claude Code and/or Codex CLI. Skills, rules and MCP servers have the same choice, per item. Untick a tool and the next apply removes what Kitroom wrote for it (kept if you edited the file since; backed up, `Undo` restores it).
   - **Model / Tools**: Claude Code only. Optional. When the model is empty and the agent is clearly read-only (a tool list with only reading tools such as `Read`, `Grep`, `Glob`), Kitroom suggests one from the name and description: `haiku` for lookups and summaries, `opus` for security or architecture audits. Press `Use` to fill it in. Kitroom decides this by fixed rules, without calling an AI.
   - **Codex model / Codex reasoning effort** (shown when Codex is ticked): Codex only, e.g. `opus` for Claude Code and a Codex model with `high` effort for Codex. Empty = Codex's default. Reasoning levels depend on the model.
   - **Instructions**: the agent's system prompt.
3. `Create agent` → `Preview & apply` → `Apply N change(s)`

Output files:

| | Global | Project |
|---|---|---|
| Claude Code | `~/.claude/agents/<name>.md` | `<project>/.claude/agents/<name>.md` |
| Codex CLI | `~/.codex/agents/<name>.toml` | `<project>/.codex/agents/<name>.toml` |

To change one, select it, edit, `Save changes`, apply again. `Delete` and then apply removes it from the tools too.

### 6-4. Skills

Same as agents; the body goes into the `SKILL.md` field. Two more fields:

- **Only when called by name** — the tool does not pick the skill on its own; it runs only when you type `/name` (Claude Code) or call it by name (Codex). Written as `disable-model-invocation: true` for Claude Code and as `policy.allow_implicit_invocation: false` in the skill's `agents/openai.yaml` for Codex.
- **Argument hint** — Claude Code only. Shown when typing `/name`, e.g. `[issue-number]` (`argument-hint`).

| | Global | Project |
|---|---|---|
| Claude Code | `~/.claude/skills/<name>/SKILL.md` | `<project>/.claude/skills/<name>/SKILL.md` |
| Codex CLI | `~/.agents/skills/<name>/SKILL.md` | `<project>/.agents/skills/<name>/SKILL.md` |

> The name `synced` is reserved by Claude.

`Import` also brings in existing skills with their other files (`scripts/`, …), which are kept as they are. These are skipped, with the reason shown:
- skills containing non-text files such as images;
- skills whose folder name differs from their `name` (applying would create a duplicate);
- skills with settings Kitroom cannot keep yet (e.g. `license` on a Codex skill, unknown frontmatter keys);
- skills containing symbolic links, or more than 200 files / 20 MB;
- Codex skills with UI settings (`agents/openai.yaml`);
- skills in the old location `~/.codex/skills`;
- skills synced from claude.ai (`~/.claude/skills/synced`).

#### Move old commands into skills

Claude Code has merged custom commands into skills, and Codex has deprecated custom prompts in favor of skills. The **Old commands** list under My skills shows the commands of the current scope:

| | Global | Project |
|---|---|---|
| Claude Code | `~/.claude/commands/*.md` | `<project>/.claude/commands/*.md` |
| Codex CLI | `~/.codex/prompts/*.md` | — |

`Move to skill` creates a Kitroom skill with the same name, settings and content, for the same tool. A Codex prompt becomes a skill that runs only when called by name, as before. Nothing in the tools changes until you preview and apply.

- **Delete the original file on the next apply** (off by default): the next preview lists the command file as deleted; it is backed up and `Undo` restores it. The file is kept if you edited it after moving, or if the skill was deleted or no longer targets that tool. A skill takes priority over a command with the same name, so keeping the file is harmless in Claude Code.
- Prompts that use argument placeholders (`$1`, `$ARGUMENTS`, `$NAME`) get a warning: Codex skills do not fill them in, so check the content after moving.
- These are not moved, with the reason shown: commands in sub-folders (`git/commit.md`) or with names not allowed for a skill, commands with a skill of the same name, and commands with frontmatter a skill cannot keep.

### 6-5. Rules (top-level instructions)

The instructions every tool reads at the start of a session: `CLAUDE.md` for Claude Code, `AGENTS.md` for Codex.

1. Click `Start with my current rules` the first time to bring in what you have.
   - If the two tools differ, Claude Code's is used and you are told. `Compare and choose…` above lets you keep Codex's instead, until the first apply.
2. Edit, `Save changes`, `Preview & apply`. The **same text** is written to every selected tool. Unticking a tool removes the `CLAUDE.md` / `AGENTS.md` Kitroom wrote for it, so that tool stops reading the rules (a file you edited since is kept).
3. `Add section` appends a common rule (e.g. "Reply in Korean") to the end.
4. `Stop managing` hands the rules back to you (tool files stay as they are).

> If Codex has an `AGENTS.override.md`, Codex reads that instead of `AGENTS.md`. The preview warns you.

### 6-6. MCP servers

MCP servers give AI tools extra capabilities (browser, databases, docs, …).

1. **Always** click `Import my current servers` first.
   Applying replaces each tool's **whole** MCP list with the app's list, so import what you already use.
2. `New` adds a server:
   - **Transport**: `stdio` (runs a command) or `http`/`sse` (URL)
   - stdio: **command** (e.g. `npx`), **arguments** (one per line), **environment** (`KEY=value`)
   - http: **URL**, **headers** (`Name=value`)
3. `Add server` → `Preview & apply`

How it is applied:

| | Global | Project |
|---|---|---|
| Claude Code | The official `claude mcp add-json … -s user` command (the config file is never edited directly) | Written to `<project>/.mcp.json` |
| Codex CLI | Only the MCP part of `~/.codex/config.toml` changes; other settings stay | `<project>/.codex/config.toml` |

Good to know:
- Secrets show as `••••`. **Saving without touching them keeps the original values.** Type a new value to change one.
- If a tool has a server the app does not list, the preview warns that applying would remove it. Click `Import` at the top left of the MCP screen.
- For **projects**:
  - Claude Code asks for approval the first time it uses a server from `.mcp.json`.
  - Codex reads `.codex/config.toml` only in trusted projects.
  - `.mcp.json` is usually committed to git: use environment references like `${GITHUB_TOKEN}` instead of literal tokens. The preview warns about literal values.
- Codex-only settings such as `startup_timeout_sec` or `enabled = false` appear under `Other Codex settings` and are kept.

**Keeping secrets in one place.** A value can be a reference like `${GITHUB_TOKEN}` instead of the token itself; references are shown as written (they hold no secret). Both tools then read the value from their environment:
- Claude Code fills in `${VAR}` in the command, arguments, environment variables, URL and headers.
- Codex fills in nothing itself, so Kitroom writes what Codex reads from the environment: `GITHUB_TOKEN=${GITHUB_TOKEN}` (same name on both sides) becomes `env_vars = ["GITHUB_TOKEN"]`, `Authorization=Bearer ${VAR}` becomes `bearer_token_env_var`, and a header whose whole value is `${VAR}` becomes `env_http_headers`. Anything else with `${VAR}` (another name, text around it, arguments, URL) reaches Codex as written, and the list shows **Codex · check** for it.
- `Move secrets to one place` (shown for a saved server with hidden env or header values; macOS and Linux) moves those values to `~/.kitroom/secrets.env`, readable only by you, and writes references in their place. A value already there under the same name is reused, so two servers with the same token share one variable. Add the line the app shows (`[ -f '…/secrets.env' ] && . '…/secrets.env'`) to your shell profile — `~/.zshenv` for zsh, `~/.bashrc` and `~/.bash_profile` for bash — and open a new terminal. Kitroom's own terminal passes the values to the CLIs it starts. Then `Preview & apply`.
- Secret-looking arguments and URL values are not moved, because Codex cannot read them from the environment.
- A server your tools cannot start gets a badge in the list and a note under its field: `Not on PATH` (the stdio command is not found on your login shell's PATH), `File missing` (a command written as a path does not exist) or `Bad URL` (an HTTP/SSE URL that does not start with `http://` or `https://`). Nothing is run to check this. Commands with variables (`${VAR}`), `~` or a path relative to where the tool starts are not judged.

> ⚠️ **If you started the app from inside Claude Code** (e.g. `npm run dev` in a Claude Code terminal), global Claude Code MCP changes are blocked, because Claude Code refuses registrations from inside its own session. Open the app normally instead.

### 6-7. Claude settings (general, permissions, hooks, output styles, keybindings, plugins)

#### General

Choose `Start with my current settings` to import the current values, then edit:

| Field | settings.json key |
|---|---|
| Model (alias such as `sonnet`, `opus`, `haiku`, `opusplan`, or a full name) | `model` |
| Effort (`low` / `medium` / `high` / `xhigh`) | `effortLevel` |
| Subagent model: used by agents that do not set their own model. An agent's own `model` (including `inherit`) wins. | `env.CLAUDE_CODE_SUBAGENT_MODEL` |
| Output style: a built-in one (`Explanatory`, `Learning`, `Concise`, `Proactive`) or the name of one of your styles. Case-sensitive. | `outputStyle` |
| Default permission mode (`default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`) | `permissions.defaultMode` |
| Extra folders Claude may work in | `permissions.additionalDirectories` |
| Environment variables. Values are hidden, except variables that only name a model (`CLAUDE_CODE_SUBAGENT_MODEL`, `ANTHROPIC_DEFAULT_*_MODEL`). | `env` |
| Status line: a command that draws the line under the prompt, with optional padding and refresh interval | `statusLine` |

- An empty field removes the key, so Claude Code uses its default.
- Environment variable values are hidden in the app; type a new value to replace one. In a project, `.claude/settings.json` is usually committed, so use `${VAR}` references instead of secrets; the preview warns about values written as-is.
- `auto` and `bypassPermissions` only work in your global settings, so they cannot be chosen for a project. The preview warns when the mode becomes `bypassPermissions` or `dontAsk`.
- Status line: type a command or use `Pick a template` (model and context usage, model / folder / git branch, subscription usage limits; they need `jq`). Claude Code passes session details as JSON on stdin. The preview lists a new or changed status line command with the hook commands, because Claude Code runs it on its own. In a project, everyone who trusts the folder runs it.
- Only these keys are managed. Every other setting, including other ones that run commands (`apiKeyHelper`, …), stays as it is.

#### Permissions

Claude Code's permission rules in `settings.json`: **Allow** runs a tool without asking, **Ask** always asks, **Deny** blocks it (Deny wins over Ask, Ask over Allow).

| | Global | Project |
|---|---|---|
| Claude Code | `~/.claude/settings.json` | `<project>/.claude/settings.json` (shared with your team) |

1. `Start with my current permissions` imports the lists from `settings.json`.
2. Add or remove rules in the three lists, or use `Add from template` (block destructive commands, protect secret files, ask before pushing, allow read-only git). Templates only add rules; a rule already in another list stays there.
3. `Save changes`, then `Preview & apply`.

- Write rules as in `settings.json`: `Tool` or `Tool(pattern)`, e.g. `Bash(npm test:*)`, `Read(./.env)`, `WebFetch(domain:github.com)`, `mcp__github`.
- Rules that never take effect are struck through with the reason, while you edit. Claude Code checks Deny, then Ask, then Allow and uses the first rule that matches, so `Bash(git push:*)` in Allow does nothing when Ask has `Bash(git:*)`. A rule already covered by a broader one in the same list (`Read(./src/**)` next to `Read`) is marked too. Kitroom compares whole-tool rules (`Bash`, `Bash(*)`), identical rules, `Bash(cmd:*)` / `Bash(cmd *)` prefixes and `mcp__server` rules; path patterns are not compared.
- Only the `allow` / `ask` / `deny` lists change. Every other setting in the file (model, env, hooks, `defaultMode`, …) and the file's formatting stay as they are. Values in `env` and other secret-looking values are hidden in the preview.
- Kitroom replaces all rules of each tool it manages (Bash, Read, …) and keeps rules for other tools. If `settings.json` has a rule for a managed tool that is not in Kitroom's lists (e.g. Claude Code added it after "don't ask again"), the preview warns before it is removed.
- Import leaves some rules in `settings.json` untouched, with the reason shown: rules written in a form Kitroom would rewrite (e.g. `Bash(*)` is written as `Bash`, `Write(…)` as `Edit(…)`), rules in more than one list, and every other rule for the same tool.
- Managed (organization) settings are never written. `settings.local.json` is written only for **Off in this project** below, and only its `skillOverrides` "off" entries and `disabledMcpjsonServers`.
- Claude Code only for now. Codex permissions work differently (sandbox profiles) and are not written yet.

#### Hooks

Hooks are commands Claude Code runs on its own at certain moments: `PreToolUse` (before a tool runs; exit code 2 blocks it), `PostToolUse` (after it succeeds), `UserPromptSubmit`, `Stop` (when Claude finishes), `Notification`, `SessionStart`, and more. They are stored in the same `settings.json`.

1. Open **Claude settings → Hooks** and choose `Start with my current hooks`. Hooks come in exactly as they are.
2. Each event lists its groups: **Tools** (the matcher, e.g. `Bash` or `Edit|Write`; empty = all tools) and the commands with an optional timeout in seconds. Add a hook with the event picker, or use `Add from template` (format files with Prettier, block `rm -rf`, notify when done on macOS / Linux). Template descriptions say what the command needs (e.g. `jq`).
3. `Save changes`, then `Preview & apply`. The preview lists every new or changed command Claude Code will run.

- Hooks run commands without asking, with your permissions. Only add commands you understand. In a project, `.claude/settings.json` is usually committed, so teammates run them too; the preview says so.
- Commands are written exactly as typed. Kitroom does not rewrite them.
- Only command hooks can be edited. Other kinds (`prompt`, `agent`, `http`) and extra fields are kept exactly as they are and can be deleted. Their secret values (headers, tokens in URLs) are hidden in the app.
- Only the `hooks` key changes; `disableAllHooks` and other settings stay as they are.
- Claude Code only for now. Codex hooks work differently and are not written yet.

#### Output styles

An output style changes how Claude Code talks to you: tone, format, how much it explains. Each style is a Markdown file in `~/.claude/output-styles/` (global) or `.claude/output-styles/` (project).

1. Open **Claude settings → Output styles** and choose `Start with my current styles`. Style files come in exactly as they are.
2. `New style`, or `Start from a template` (Plain language, Review only, Writing partner). Fields: **File name** (`<name>.md`), **Name** shown in Claude Code (empty = the file name), **Description**, **Keep Claude Code's coding instructions** (`keep-coding-instructions`; turn it off for styles that are not about coding) and the **Instructions**.
3. `Save changes`, then `Preview & apply`.
4. To use a style, set **General → Output style** to its name (or run `/config` in Claude Code). Claude Code reads style files when it starts.

- Files are written exactly as stored. A file you did not change in the app stays byte for byte. Other frontmatter keys are kept.
- Deleting or renaming a style removes the old file on the next apply (with backup and undo). `Stop managing` leaves the files as they are.
- Not imported: files whose names have characters other than letters, numbers, `-` and `_`, files with broken frontmatter, links and folders.
- Claude Code only.

#### Keybindings

Claude Code's keyboard shortcuts in `~/.claude/keybindings.json` (global only: Claude Code has no project keybindings).

1. Open **Claude settings → Keybindings** and choose `Start with my current keybindings`. The file comes in exactly as it is.
2. Each row is **Where** (the context, e.g. `Chat`), **Key** (e.g. `ctrl+e`, `meta+p`, or a chord such as `ctrl+k ctrl+s`) and **Action** (e.g. `chat:externalEditor`; `command:compact` runs a slash command). Tick **Off** to turn a default key off (`null`). `Add from template`: edit the prompt in your editor with Ctrl+E, turn off Ctrl+S (stash), shortcuts for `/compact` and `/clear`.
3. `Save changes`, then `Preview & apply`. Claude Code picks up the change right away.

- Kitroom catches what Claude Code would silently ignore: an unknown modifier (`ctl+k`), a space next to `+`, keys that cannot be changed (Ctrl+C, Ctrl+D, Ctrl+M, Ctrl+[, Ctrl+I, Ctrl+H) and the same key twice in one context. Actions not in Claude Code's docs get a warning but are kept.
- Only `bindings` changes; `$schema` and other keys stay. A file that means the same is not rewritten.

#### Off in this project

In **this project** scope, **Claude settings → Off in this project** turns skills and the project's `.mcp.json` servers off in this project, for you only. Uncheck an item, `Save`, then apply: Kitroom writes Claude Code's own settings for this into `.claude/settings.local.json` (the file Claude Code's `/skills` menu saves to), with the usual preview, backup and undo.

- Skills are hidden with `skillOverrides` ("off"); `.mcp.json` servers are rejected with `disabledMcpjsonServers`. Other keys in the file and other skill states (such as name-only) stay as they are.
- Skills from marketplace plugins are not affected by `skillOverrides`: turn the plugin off instead.
- Your own MCP servers can be turned off per project only in Claude Code's `/mcp` panel, which saves to `~/.claude.json`. Kitroom does not write that file.
- Codex: not yet. Kitroom has not checked how Codex merges a project's `.codex/config.toml` over your own settings for this.
- Open Claude Code sessions pick changes up after a restart.

#### Plugins

Claude Code plugins bundle skills, agents, commands, hooks and MCP servers. **Claude settings → Plugins** shows them with Claude Code's own `claude plugin list`, so it needs the Claude Code CLI.

- **Installed plugins**: each plugin with its marketplace, whether it is on, where it is installed (User, Project, Local, Managed, From claude.ai, This session) and what it contains (names only; MCP server settings are never shown). Click a row for its version, description, load errors and notes.
- **Marketplaces**: the marketplaces you added and where they come from, with **Update** (fetch its latest plugin list) and **Remove**. **Add a marketplace** takes `owner/repo` (or `owner/repo#branch`), a git or https URL, or a folder path, and where to declare it. Adding asks first and shows the settings file it changes; its undo removes the marketplace again while none of its plugins is installed. Removing deletes it from every settings file and has no undo: Claude Code also uninstalls the plugins installed from it and deletes their options, secrets and data, and the confirm lists those plugins. Add only marketplaces you trust. Sources with spaces or characters such as `&` can't be added from Kitroom; add them in a terminal. A marketplace hosted on claude.ai is changed on claude.ai.
- **Turn on / Turn off / Remove** on a plugin, and **Install a plugin** (`name@marketplace`, with `Show installable` for suggestions from your marketplaces, and where to install it). Each change asks first, showing the exact command and the settings file Claude Code will change (`~/.claude/settings.json`, `.claude/settings.json` or `.claude/settings.local.json`).
- Changes run Claude Code's own `claude plugin install | uninstall | enable | disable`. Kitroom never edits `enabledPlugins` itself. Before each command it backs up that settings file to `~/.kitroom/backups/plugins/`.
- **Changes made from Kitroom** lists what was run, with **Undo**, which runs the opposite command (remove after install, turn on after turn off). Undo does not copy the backup back, so other settings saved since stay; the backup is there to restore by hand.
- Remove keeps the plugin's data folder (`--keep-data`), so installing it again gets it back. Its options are removed.
- If a marketplace asks to run an install command, Kitroom does not accept it. Claude Code then refuses the install, and you can run it in a terminal where you see the command.
- Not changed from here: plugins your organization requires, managed or session-only plugins, plugins not from a marketplace, and plugins installed in another project. A plugin from claude.ai can only be turned on or off.
- Plugin hooks and MCP servers run with your permissions. Install and turn on only plugins you trust. A Project install goes in `.claude/settings.json`, which your team usually shares.
- Open Claude Code sessions pick up the change after `/reload-plugins` or a restart.

### 6-8. Codex settings (default model, command rules, hooks)

Shown when Codex is detected. Kitroom manages one value in Codex's `config.toml` (`~/.codex/config.toml`, or `.codex/config.toml` in a project, which Codex reads only in trusted projects): the top-level `model`.

1. Open **Codex settings** and choose `Start with my current settings` to import the current value.
2. Type a model name, `Save changes`, then `Preview & apply`. An empty field removes the key, and Codex uses its own default.

- Only the one `model = …` line changes. Profiles (`[profiles.*]`, which have their own `model`), approval and sandbox settings, MCP servers you wrote, comments and formatting stay as they are. If the file is not valid TOML, or Kitroom cannot change the line without touching anything else, it refuses and asks you to change it by hand.
- An agent's own Codex model (agent editor → Codex model) still wins for that agent.
- If the model is changed outside Kitroom, the file is listed in the "changed outside Kitroom" banner. Changes to keys Kitroom does not manage are not reported.

**Command rules.** Codex decides which commands may run outside its sandbox with rules files (`prefix_rule`). Kitroom writes one file of its own, `~/.codex/rules/kitroom.rules` (or `.codex/rules/kitroom.rules` in a project, read only in trusted projects). Your other rules files, such as `default.rules` where Codex saves "always allow" answers, and the sandbox and approval settings in `config.toml` are not changed.

1. Open **Command rules** and choose `Start an empty list`.
2. `Add rule`: type the command's first words (`git push`) and pick `Allow` (runs without asking), `Ask first` or `Block`. A reason is optional; Codex shows it when it asks or blocks.
3. Or `Add from Claude Code permissions`: Claude Code's `Bash(git push:*)` and `Bash(git push *)` rules are added (allow → Allow, ask → Ask first, deny → Block). An exact command such as `Bash(npm test)` is left out, because a Codex rule always matches a prefix and would allow more.
4. `Save changes`, `Preview & apply`, then restart Codex. New allow rules are listed in the preview.

- A rule matches commands that start with exactly those words: `git push` matches `git push origin main`, not `git -C dir push`. When several rules match, the most restrictive one wins. Codex marks rules as experimental.
- Emptying the list removes `kitroom.rules` on the next apply. `Stop managing` leaves it.

**Hooks.** Codex's `hooks.json` (`~/.codex/hooks.json`, or `.codex/hooks.json` in a project) has the same shape as Claude Code's hooks, so the editor is the same as in Claude settings (section 6-7).

1. Open **Hooks** and choose `Start with my current Codex hooks`.
2. Add hooks, or `Add from Claude Code hooks` to copy Claude Code's command hooks for events Codex has. Copied commands that use `$CLAUDE_PROJECT_DIR` are pointed out: Codex runs hooks in the session's folder and does not set it.
3. `Save changes`, `Preview & apply`. New or changed commands are listed in the preview.
4. In Codex, run `/hooks` and trust the new hooks. Codex skips a new or changed hook until you do.

- Only `hooks` in the file changes; other keys such as `description` stay. Other handler types (`mcp_tool`) and fields (`statusMessage`, `commandWindows`, `async`) are kept but not edited. Hooks in a `[hooks]` table of `config.toml` are not read or changed.

### 6-9. Terminal

1. Click `+ Claude Code`, `+ Codex CLI`, `+ Shell`, … under `New tab`.
   - A greyed-out button means that CLI was not found on your PATH.
2. Switch tabs at the top; close with `×`. Tabs keep running while you use other screens.
3. With a project selected, tabs start in that folder (shown as `Runs in …`).

Shortcuts (⌘ on macOS, Ctrl on Windows/Linux):

| Keys | Action |
|---|---|
| ⌘/Ctrl + F | Find in output (Enter next, Shift+Enter previous, Esc close) |
| ⌘/Ctrl + `+` / `-` | Larger / smaller text (remembered) |
| ⌘/Ctrl + 0 | Default text size |
| Ctrl + Shift + C / V | (Windows/Linux) Copy / paste. Plain Ctrl+C interrupts the program. |

- Click `https://…` links in the output to open them in your browser.
- When a program exits, a `Run again` button appears.

### 6-10. Settings

- **Language**: system / 한국어 / English
- **Theme**: system / light / dark
- **Tools**: turned-off tools are hidden in Overview and Terminal.
- **Check for new versions on launch**: asks GitHub for the latest release and shows a banner if there is a newer one. Nothing is installed automatically. Turn it off and the app makes no network requests at all.
- Settings live in `~/.kitroom/settings.json`.

---

## 7. What is supported

| Tool | View | Write |
|---|---|---|
| Claude Code | ✅ | ✅ Agents, skills, rules, MCP, settings (model, permission mode, env, …), permissions, hooks (global and project) |
| Codex CLI | ✅ | ✅ Agents, skills, rules, MCP (global and project) |
| Copilot CLI | ✅ | ❌ |
| Antigravity CLI | ✅ | ❌ |

---

## 8. When something goes wrong

### Undo in the app
Most problems are solved with `Apply history → Undo`.
Files you edited yourself after applying are left alone (the notice tells you which).

### Restore by hand
If the app will not open:

- Backups:
  - global: `~/.kitroom/backups/<date-time-…>/`
  - project: `~/.kitroom/projects/<project-…>/backups/<date-time-…>/`
- `manifest.json` in that folder lists each **original path (`path`)** and its **backup file (`backup`, e.g. `000.bak`)**.
  Copy the `.bak` file back to the original path. `backup: null` means the app created that file: delete it.
- Claude Code global MCP servers: `claude mcp list` / `claude mcp remove <name> -s user`.

> Backups may contain secrets such as MCP tokens, so they are readable only by you. Do not share them.

### Uninstall completely
1. Remove the app (macOS: move it to the Trash / Windows: Settings → Apps).
2. Delete the app data: the `~/.kitroom` folder.
   (Tool config files you applied stay. Undo first if you want them back.)

### Common messages

| Message | Meaning / fix |
|---|---|
| "inside a Claude Code session…" (MCP apply blocked) | The app was started from inside Claude Code. Open it normally. |
| "changed since the preview. Preview again" | A file changed after the preview. Preview again — this is a safety check. |
| A greyed-out terminal button | The CLI was not found. Check `which claude` (Windows: `where claude`) in a normal terminal. |
| "This file was not created by Kitroom" | A file with the same name exists and will be replaced. The original is backed up. |

---

## 9. Known limitations

- Not code-signed yet, so the OS warns on install (section 2). To update, download the new version when the banner tells you (or run `brew upgrade --cask kitroom`).
- Copilot CLI and Antigravity CLI are **view only**. Their file locations follow the official docs but have not been tried on a real install.
- Claude Code's `local` MCP scope (one project, not shared) is not supported yet.
- Skills containing non-text files (images, …) are not imported.

---

## 10. Questions and ideas

Report bugs and ideas in [GitHub Issues](https://github.com/dev-aiden/kitroom/issues) (forms are provided).
Report security problems privately through [security advisories](https://github.com/dev-aiden/kitroom/security/advisories/new), not as a public issue.

> ⚠️ Before posting screenshots or files, **make sure no tokens, passwords or emails are visible.**
> Never attach `~/.kitroom/backups`, `~/.claude.json`, `auth.json` or similar files.

# Gallery

Starter templates shown in Kitroom under **Templates**. They are bundled
into the app at build time; the app never downloads templates.

| Folder | File | Becomes |
|---|---|---|
| `agents/` | `<name>.md` | an agent (frontmatter: `name`, `description`, optional `model`, `tools`). Set `model` only where the editor suggests the same one (`packages/model/model-hint.ts`); `npm test` checks this. |
| `skills/` | `<name>.md` | a skill (frontmatter: `name`, `description`) |
| `rules/` | `<id>.md` | a section appended to the top-level rules |
| `mcp/` | `<name>.json` | an MCP server (`{ title, summary, server }`) |
| `hooks/` | `<id>.json` | a Claude Code hook added to an event (`{ title, summary, event, matcher?, command, timeout? }`). Say in the summary what the command needs (jq, an OS). |
| `output-styles/` | `<id>.md` | a Claude Code output style: frontmatter `name`, `description`, `keep-coding-instructions` (`true`/`false`) + the instructions |
| `keybindings/` | `<id>.json` | Claude Code keybindings added to `~/.claude/keybindings.json` (`{ title, summary, bindings: [{ context, key, action }] }`; `action: null` turns a default key off) |
| `statusline/` | `<id>.json` | a Claude Code status line (`{ title, summary, command, padding?, refreshInterval? }`). The command gets session details as JSON on stdin; say in the summary what it needs (jq). |
| `permissions/` | `<id>.json` | Claude Code permission rules added to the lists (`{ title, summary, allow?, ask?, deny? }`, rules written as in settings.json, e.g. `Bash(rm -rf:*)`) |

Every template needs `title.en`, `title.ko`, `summary.en` and `summary.ko`.
Frontmatter is flat `key: value` lines only (no YAML lists or quotes).
The `name` must equal the file name. Instructions are written in English.

Never put secrets in templates. MCP `env` / `headers` values must be
`${VAR}` references. `npm test` checks all of this.

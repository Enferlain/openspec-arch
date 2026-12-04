# OpenCode

OpenCode is extended by JavaScript/TypeScript plugins (`plugins` in `opencode.json`, or files in `.opencode/plugin/`), and reads `AGENTS.md` and configured skill paths. `openspec-arch init` installs the skills and the managed block. No adapter is shipped for it yet: a plugin would call the CLI for each behavior.

| Behavior | OpenCode mechanism |
|---|---|
| Session start | `event` hook on `session.created`, or `experimental.chat.system.transform` to add `openspec-arch prime`'s output to the system prompt |
| After compaction | `experimental.session.compacting`: run `openspec-arch session <id> --compacted` and add `prime`'s output to `output.context` |
| Read of an architecture file | `tool.execute.after` for the `read` tool: append `openspec-arch context --file <path> --lines <from>:<to>` to `output.output` |
| Search | `tool.execute.after` for `grep` and `bash`: the output to `openspec-arch context --search-output -`, appended to `output.output` |
| Bead write, before | `tool.execute.before` for `bash` on `bd create`/`bd update`: throw an error carrying the cited governing text to stop it once |
| Bead write, after | `tool.execute.after` for the same command: cited IDs that don't resolve, appended to the output |
| Acceptance permission | `permission.ask` hook, or a `permission` rule in `opencode.json` asking for `openspec-arch accept *`; and `accept` needs an interactive terminal |
| Failures | The plugin catches the CLI's failure and appends a note instead of throwing (throwing would block the tool) |
| Active change | `openspec-arch use <change> --session <sessionID>`, using the hook input's `sessionID` |

**Verified** from the plugin API's type definitions (`@opencode-ai/plugin` 1.15.10, installed with OpenCode 2.2.6): `tool.execute.before(input: {tool, sessionID, callID}, output: {args})`, `tool.execute.after(input: {tool, sessionID, callID, args}, output: {title, output, metadata})`, `experimental.session.compacting(input: {sessionID}, output: {context, prompt})`, `experimental.chat.system.transform`, `permission.ask` and `event`. **Not verified:** tool names (`read`, `grep`, `bash`) and the exact shape of `args` for each, which a plugin must check first.

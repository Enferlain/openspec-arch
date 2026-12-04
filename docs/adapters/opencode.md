# OpenCode

OpenCode is extended by JavaScript/TypeScript plugins (listed under `plugin` in `opencode.json`), and reads `AGENTS.md` and the paths listed under `instructions`. `openspec-arch init` installs the skills and the managed block. No adapter is shipped for it yet: a plugin would call the CLI for each behavior.

| Behavior | OpenCode mechanism |
|---|---|
| Session start | `experimental.chat.system.transform`: add `openspec-arch prime`'s output to the system prompt (the `event` hook can't add context) |
| After compaction | `event` on `session.compacted`: run `openspec-arch session <id> --compacted`; `experimental.chat.system.transform` then adds `prime` again. (`experimental.session.compacting` runs before compaction and feeds the summarizer, so it is the wrong place) |
| Read of an architecture file | `tool.execute.after` for the read tool: append `openspec-arch context --file <path> --lines <from>:<to>` to `output.output` |
| Search | `tool.execute.after` for the grep and shell tools: the output to `openspec-arch context --search-output -`, appended to `output.output` |
| Bead write, before | `tool.execute.before` for the shell tool on `bd create`/`bd update`: throw an error carrying the cited governing text to stop it once. With `hooks: {beadWrites: after}` in `openspec/arch.yaml`, don't block |
| Bead write, after | `tool.execute.after` for the same command: cited IDs that don't resolve (and the text, when not blocking), appended to the output |
| Acceptance permission | `permission.ask` returning `status: "ask"` for `openspec-arch accept`, or an `ask` entry in the `permission` settings; and `accept` needs an interactive terminal |
| Failures | After a tool runs, the plugin catches the CLI's failure and appends a note; before it runs, it lets the tool run (throwing would block it) |
| Active change | `openspec-arch use <change> --session <sessionID>`, using `sessionID` from the `tool.execute.*` hooks' input |

**Verified** from the plugin and SDK type definitions installed with OpenCode 2.2.6 (`@opencode-ai/plugin` 1.15.10 and `@opencode-ai/sdk`, in the same `node_modules`): `tool.execute.before(input: {tool, sessionID, callID}, output: {args})`; `tool.execute.after(input: {tool, sessionID, callID, args}, output: {title, output, metadata})`; `experimental.session.compacting` (before compaction); `experimental.compaction.autocontinue` (after it); `experimental.chat.system.transform`; `permission.ask` (output `status`); `event`, with a `session.compacted` event type; and the config's `plugin` list.

**Not verified:** the tool names and the shape of `args` for each tool, whether `experimental.chat.system.transform` receives a session ID, and the `permission` pattern syntax for `openspec-arch accept`. A plugin must check them first.

# OMP (oh-my-pi)

OMP is extended by TypeScript extensions (`--extension`, `--hook`, discovered extensions and plugins), and supports skills. `openspec-arch init` installs the skills and the managed block. No adapter is shipped for it yet: an extension would call the CLI for each behavior.

| Behavior | OMP mechanism |
|---|---|
| Session start | `session_start` event, or `before_agent_start`, which can add to the system prompt: `openspec-arch prime`'s output |
| After compaction | `session_compact` (or `session_before_compact`): `openspec-arch session <id> --compacted`, then `prime` on the next `before_agent_start` |
| Read of an architecture file | `tool_result` for the read tool: return extra content with `openspec-arch context --file <path> --lines <from>:<to>` |
| Search | `tool_result` for search and shell tools: the output to `openspec-arch context --search-output -`, added to the result |
| Bead write, before | `tool_call` on a shell command running `bd create`/`bd update`: block it once (`block: true` with a reason carrying the cited governing text) |
| Bead write, after | `tool_result` for the same command: cited IDs that don't resolve |
| Acceptance permission | A `tool_call` handler can block or confirm `openspec-arch accept`; and `accept` needs an interactive terminal |
| Failures | Handlers run with a timeout; on the CLI's failure, add a note to the result instead of blocking |
| Active change | `openspec-arch use <change> --session <id>` with OMP's session ID |

**Verified** in OMP 18.12.6, from the installed runtime: the events `session_start`, `session_before_compact`, `session_compact`, `before_agent_start` (which can modify the system prompt), `tool_call` (whose handlers can return `block: true`, and collect `additionalContext`), and `tool_result` (whose handlers can replace the result's `content`), each run with a handler timeout. **Not verified:** tool names and argument shapes, which an extension must check first.

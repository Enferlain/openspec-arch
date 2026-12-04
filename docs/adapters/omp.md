# OMP (oh-my-pi)

OMP is extended by TypeScript extensions (`--extension`, `--hook`, discovered extensions and plugins), and supports skills. `openspec-arch init` installs the skills and the managed block. No adapter is shipped for it yet: an extension would call the CLI for each behavior.

| Behavior | OMP mechanism |
|---|---|
| Session start | `before_agent_start`, which can change the system prompt: add `openspec-arch prime`'s output (`session_start` marks the start) |
| After compaction | `session_compact`: `openspec-arch session <id> --compacted`; the next `before_agent_start` adds `prime` again |
| Read of an architecture file | `tool_result` for the read tool: return `content` with `openspec-arch context --file <path> --lines <from>:<to>` added |
| Search | `tool_result` for search and shell tools: the output to `openspec-arch context --search-output -`, added to `content` |
| Bead write, before | `tool_call` on a shell command running `bd create`/`bd update`: return `block: true` with a reason carrying the cited governing text, once. With `hooks: {beadWrites: after}` in `openspec/arch.yaml`, don't block |
| Bead write, after | `tool_result` for the same command: cited IDs that don't resolve (and the text, when not blocking) |
| Acceptance permission | A `tool_call` handler can block `openspec-arch accept` (no permission-prompt mechanism was checked); and `accept` needs an interactive terminal |
| Failures | Handlers run with a timeout; after a tool runs, add a note to `content`; before it runs, return nothing so the tool runs |
| Active change | `openspec-arch use <change> --session <id>` with OMP's session ID |

**Verified** in OMP 18.12.6, by reading the runtime bundled in the installed binary (`bin/.omp-wrapped`; `omp --help` shows only the extension flags): the events `session_start`, `session_before_compact`, `session_compact`, `before_agent_start` (its emitter collects system-prompt changes), `tool_call` (its emitter aggregates handlers' `block` and `additionalContext`, with a per-handler timeout) and `tool_result` (handlers can replace the result's `content`). **Not verified:** tool names, argument shapes and the session ID's field, which an extension must check first.

# Hermes

Hermes Agent runs shell-script hooks declared under `hooks:` in `~/.hermes/config.yaml`; each command must be allowed on first use (`~/.hermes/shell-hooks-allowlist.json`). It also supports skills and plugins. `openspec-arch init` installs the skills and the managed block. No adapter is shipped for it yet: hooks would call the CLI for each behavior.

Hermes hooks speak the Claude Code dialect as well as their own, so most behaviors map directly.

| Behavior | Hermes mechanism |
|---|---|
| Session start | `pre_llm_call` returning `{"context": "<openspec-arch prime output>"}`. It runs before every model call, so the hook adds `prime` only when the session's ledger says it hasn't been shown |
| After compaction | `post_compaction` (an observer, once per committed compaction) runs `openspec-arch session <id> --compacted`; the next `pre_llm_call` then adds `prime` again, since the ledger is empty |
| Read of an architecture file | `post_tool_call` is an observer: its output isn't used. Falls back to the skills (`openspec-arch context <id>`, `context --file`) |
| Search | Falls back to the skills and the CLI, for the same reason |
| Bead write, before | `pre_tool_call` on a shell command running `bd create`/`bd update`: `{"decision": "block", "reason": "<cited governing text>"}` once (or exit code 2). With `hooks: {beadWrites: after}` in `openspec/arch.yaml`, don't block |
| Bead write, after | Falls back to the CLI (`openspec-arch context --bead <id>`): `post_tool_call` can't add context |
| Acceptance permission | `pre_tool_call` on `openspec-arch accept` returning `{"action": "approve", "message": "…"}`, Hermes's escalation to human approval; and `accept` needs an interactive terminal |
| Failures | Hooks fail open (unless `fail_closed`, which applies only to `pre_tool_call`): before a tool runs, a failing hook should exit 0 with no output; observers can't add a note |
| Active change | `openspec-arch use <change> --session <session_id>`, from the payload's `session_id` |

**Verified** in Hermes Agent (build 2026.9.24), from its installed source (`agent/shell_hooks.py`, `hermes_cli/plugins.py`, `tools/calls.py`) and `hermes hooks test`:
- the payload on stdin has `hook_event_name`, `tool_name`, `tool_input`, `session_id` and `cwd`;
- `pre_tool_call` is the only blocking event, and accepts `{"decision": "block", "reason": …}`, `{"action": "block", "message": …}`, exit code 2, `{"action": "modify", "args": …}` and `{"action": "approve", …}`;
- `pre_llm_call` accepts `{"context": "…"}`;
- `post_tool_call` and `post_compaction` are observers;
- `on_session_start`, `transform_tool_result` and `transform_terminal_output` exist among the plugin hooks.

**Not verified:** whether `transform_tool_result` (a plugin hook) could carry read and search context; that would need a Hermes plugin rather than a shell hook.

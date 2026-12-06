# Codex adapter

The adapter gives Codex agents architecture context where they work: at session start, after reading or searching architecture through the shell, and before a bead lands. It is one command, `openspec-arch hook codex <event>`, that turns Codex's hook payload into the same events the Claude Code adapter uses and calls the same core in the CLI; it parses no architecture and makes no policy of its own.

```sh
openspec-arch init --adapter codex
```

adds to `.codex/hooks.json`, keeping every other hook:

| Event | Matcher | Action |
|---|---|---|
| `SessionStart` | all | `prime`; after `compact` or `clear`, first `session --compacted` |
| `PreToolUse` | `Bash` | a `bd create`/`bd update` citing governing text the session hasn't seen is blocked once with that text |
| `PostToolUse` | `Bash` | context for architecture files read with `cat`, `head`, `tail`, `sed -n`, `less`, `bat` or `nl`; search context from `path:line:` output; after `bd create`/`bd update`, cited IDs that don't resolve |

Codex reads the skills from `.agents/skills/`, which `init` always installs, and the managed block in `AGENTS.md`. `--adapter` can be given more than once (`--adapter claude-code --adapter codex`). No permission rule for `accept` is added: `accept` already refuses without an interactive terminal.

## Trust

Codex runs a project's `.codex/hooks.json` only when both are true:

- **The project is trusted**: `config.toml` has `[projects."<path>"] trust_level = "trusted"` for that folder. An entry for a parent folder (even `"/"`) doesn't count.
- **Each hook is trusted**: Codex keeps per-hook trust in `config.toml` under `hooks.state."<hooks file>:<event>:<group>:<hook>"`, and asks again when anything in a hook's entry changes: adding a `statusMessage` to otherwise unchanged entries reset their trust in the VS Code extension (2026-12-06). The adapter's entries stay the same across versions so that an upgrade doesn't ask again unless they change.

Until both hold, Codex skips the hooks, and in `codex exec` it does so without any message; agents then rely on the skills and the CLI. In the VS Code extension, the project's hooks panel lists every hook by event, with the warning "Hooks run outside of the sandbox and may be unsafe", a **Trust** button and an on/off switch for each, and **Trust all**. Each of the adapter's hooks is labelled there by its `statusMessage` (`openspec-arch: loading architecture context`, `checking bead citations`, `adding architecture context`), which Codex also shows while the hook runs.

## Behaviors

| Behavior | How |
|---|---|
| Session start | `SessionStart` (`startup`, `resume`): `prime`'s output as additional context |
| After compaction | `SessionStart` with `source: "compact"`, which Codex sends after each compaction with the same session ID: the session's ledger is cleared, then `prime` |
| Read of an architecture file | Codex reads files through its shell, so a read is a `PostToolUse` `Bash` whose command is a simple read (`cat F`, `head -n N F`, `tail -n N F`, `sed -n 'A,Bp' F`, `less`, `bat`, `nl`): `context --file` for the lines printed, with the session ID. Other commands (pipelines into scripts, `git show`) add no read context |
| Search | `PostToolUse` `Bash`: the command's output (`tool_response`, a string) is searched for `path:line:` hits in architecture files |
| Bead write, before | `PreToolUse` `Bash` running `bd create`/`bd update` that cites IDs whose governing text the session hasn't been shown at its current fingerprint: denied once with the text as the reason; the retry runs. With `hooks: {beadWrites: after}` in `openspec/arch.yaml`, nothing is blocked |
| Bead write, after | `PostToolUse` of the same command: cited IDs that don't resolve (and the text, when not blocking). Codex fires `PostToolUse` for failed commands too, so this also runs after a write that failed; it then only repeats what is true of the command |
| Acceptance permission | None added; `accept` needs an interactive terminal |
| Failures | A failure or timeout becomes a note in the agent's context after a tool runs; before it runs, the tool runs unhindered. Each hook has a 30-second limit; the adapter gives up after 10 seconds of loading the project |
| Active change | A path inside `openspec/changes/<c>/`, else the session's `openspec-arch use` selection (`openspec-arch use <change> --session <id>`), else none |

**When Codex changes its payloads.** If a `Bash` payload lacks `tool_input.command` or a string `tool_response`, the adapter adds a note, once per tool per session, that context was skipped and that it was checked against Codex 0.174.0. `openspec-arch init --check` reports whether the installed hooks are outdated.

Every behavior is also available by running the CLI directly: `prime`, `context --file`, `context --search-output`, `context --bead`, `session --compacted`.

## Verified against Codex 0.174.0

Captured on 2026-12-06 with recording hooks in a scratch project through `codex exec`, on Codex 0.163.0 and 0.174.0 (the payloads have the same shape). The samples are the test inputs in `tests/fixtures/codex/` (project paths replaced by `<project>`).

**Common fields.** Every payload has `session_id`, `cwd`, `hook_event_name`, `model`, `permission_mode` and `transcript_path`; tool events add `turn_id`, `tool_name`, `tool_input` and `tool_use_id`.

**SessionStart.** `source` is `startup`, `resume` or `compact`. A compaction fires `PreCompact` and `PostCompact` (`trigger: "auto"`), then `SessionStart` with `source: "compact"` and the same `session_id`.

**PostToolUse, Bash:**

```json
{
  "hook_event_name": "PostToolUse",
  "tool_name": "Bash",
  "tool_input": { "command": "sed -n 10,15p openspec/architecture/runstate.md" },
  "tool_response": "## Publication\n<!-- id: runstate.publication -->\n…"
}
```

Unlike Claude Code's, `tool_response` is the command's output as a string, and a failed command still fires `PostToolUse` with its error text. Edits arrive as `apply_patch` with the patch in `tool_input.command`; the adapter doesn't act on them yet.

**Output.** Codex reads Claude Code's format: `{"hookSpecificOutput": {"hookEventName": …, "additionalContext": …}}` from `SessionStart` and `PostToolUse` reached the model, and `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": …}}` stopped the command, the model saw the reason, and its retry ran.

**Commands run without a shell.** A hook command that starts with an environment assignment (`VAR=x cmd`) didn't run; the adapter's commands are plain `openspec-arch hook codex <event>`.

## Verified in a session

On a scratch project with `openspec-arch init --adapter codex`, in `codex exec` (0.174.0, `gpt-6.2-sol`), with hook trust bypassed for the run:

- `prime`'s output was in the model's context at session start.
- `sed -n 10,15p openspec/architecture/runstate.md` added the context of lines 10–15 (`runstate.publication` and its ancestor).
- In a fresh session, `bd create … "Implements §runstate.publication"` was denied once with that governing text; the retry ran.
- In a session that had already read those lines, the same `bd create` ran unblocked, as it should.

In the Codex VS Code extension (2026-12-06; it bundles its own Codex, 0.173.0-alpha), on this repository with both adapters installed and the hooks trusted in the extension's hooks panel:

- `prime`'s output (`Architecture: 1 documents, 6 IDs.`) was in the model's context at session start.
- `sed -n 1,20p openspec/architecture/core.md` added the context of lines 1–20.
- `bd create --help --description "§core.writes"` was denied once (`openspec-arch: this bead cites governing text not yet shown in this session.`); the retry ran.
- No payload-drift note appeared, so the extension's payloads carry the fields the adapter reads.

**Not verified yet:** the trust prompts of the interactive Codex CLI (the extension's panel is described above).

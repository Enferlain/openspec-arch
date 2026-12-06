# Claude Code adapter

The adapter gives Claude Code agents architecture context where they work: at session start, after reading or searching architecture, and before a bead lands. It is one command, `openspec-arch hook claude-code <event>`, that turns Claude Code's payload into the events every adapter shares and calls the same core in the CLI (the [Codex adapter](codex.md) uses it too); it parses no architecture and makes no policy of its own.

```sh
openspec-arch init --adapter claude-code
```

adds to `.claude/settings.json`, keeping every other hook and setting:

| Event | Matcher | Action |
|---|---|---|
| `SessionStart` | all | `prime`; after `compact` or `clear`, first `session --compacted` |
| `PostToolUse` | `Read\|Grep\|Bash` | context for reads of architecture files, with the Read tool or a simple shell read (`cat`, `head`, `tail`, `sed -n`, `less`, `bat`, `nl`); search context from `path:line:` output; after `bd create`/`bd update`, cited IDs that don't resolve |
| `PreToolUse` | `Bash` | a `bd create`/`bd update` citing governing text the session hasn't seen is blocked once with that text |

plus `"permissions": {"ask": ["Bash(openspec-arch accept:*)", "Bash(openspec-arch maintain --apply:*)"]}` (a rule matches the command's start, so `maintain --apply` asks when `--apply` comes first, as the skills write it), and the skills in `.claude/skills/`. Each hook has a 30-second limit in Claude Code. The adapter also gives up after 10 seconds of waiting (for loading the project); work already running past that is bounded by Claude Code's limit.

## Behaviors

| Behavior | How |
|---|---|
| Session start | `SessionStart` (`startup`, `resume`): `prime`'s output as additional context |
| After compaction | `SessionStart` with `source: "compact"` (or `clear`): the session's ledger is cleared, then `prime` |
| Read of an architecture file | `PostToolUse` `Read` of a file under `openspec/architecture/` or a change's `architecture/`: `context --file <path> --lines <from>:<to>` for the lines read, with the session ID. The same for a `Bash` command that is a simple read (`cat F`, `head -n N F`, `tail -n N F`, `sed -n 'A,Bp' F`, `less`, `bat`, `nl`); other commands add no read context, and a range already shown by either route isn't repeated |
| Search | `PostToolUse` `Grep` (content or file names) and `Bash` (stdout): `context --search-output` for hits in architecture files |
| Bead write, before | `PreToolUse` `Bash` running `bd create`/`bd update` that cites IDs: if their governing text wasn't shown in the session at its current fingerprint, the call is denied once with the text as the reason; the retry runs. A command counts when one of its simple commands starts with `bd` and its subcommand, after any global flags, is `create` or `update`; one that only mentions it (in `echo`, `grep`, a commit message) doesn't. Without a session ID there's nothing to remember the block by, so the write isn't blocked and the text comes after it |
| Bead write, after | `PostToolUse` of the same command: cited IDs that don't resolve. With `hooks: {beadWrites: after}` in `openspec/arch.yaml`, nothing is blocked and the text is added here instead |
| Acceptance permission | `permissions.ask` rule for `openspec-arch accept`, on top of its terminal requirement |
| Maintenance permission | `permissions.ask` rule for `openspec-arch maintain --apply`, which writes beads; the dry run needs no permission |
| Failures | A failure or timeout becomes a note in the agent's context ("architecture context could not be loaded"); before a tool runs, it lets the tool run |
| Active change | A path inside `openspec/changes/<c>/`, else the session's `openspec-arch use` selection, else none (accepted text, with notices of changes proposing revisions) |

**When Claude Code changes its payloads.** Nothing is gated on Claude Code's version. If a payload lacks the fields the adapter reads (a `Read` without `tool_input.file_path`, a `Grep` without `content` or `filenames`, a `Bash` without `stdout`), the adapter doesn't skip silently: it adds a note, once per tool per session, that context was skipped and that the adapter was checked against Claude Code 2.1.263. After upgrading openspec-arch, `openspec-arch init --check --adapter claude-code` reports whether the installed hooks are outdated.

Every behavior is also available by running the CLI directly: `prime`, `context --file`, `context --search-output`, `context --bead`, `session --compacted`.

## Verified against Claude Code 2.1.263

Captured on 2026-12-04 with a hook that recorded its stdin, in a scratch project, through `claude -p`. The samples are the test inputs in `tests/fixtures/claude-code/` (project paths replaced by `<project>`).

**Common fields.** Every payload has `session_id`, `transcript_path`, `cwd` and `hook_event_name`; tool events add `prompt_id`, `permission_mode`, `tool_name`, `tool_input` and `tool_use_id`.

**SessionStart.** `source` is `startup`, `resume` or `compact`. After `/compact`, `PreCompact` (`trigger: "manual"`) fires, then `SessionStart` with `source: "compact"` and **the same `session_id`**.

**PostToolUse, Read:**

```json
{
  "hook_event_name": "PostToolUse",
  "tool_name": "Read",
  "tool_input": { "file_path": "<project>/openspec/architecture/runstate.md", "offset": 10, "limit": 6 },
  "tool_response": {
    "type": "text",
    "file": { "filePath": "<project>/openspec/architecture/runstate.md", "content": "…", "numLines": 6, "startLine": 10, "totalLines": 20 }
  }
}
```

`file_path` is absolute; `startLine` and `numLines` give the range read.

**PostToolUse, Grep:** `tool_response.content` holds the matches as `path:line:text`, with paths relative to `cwd` (in `content` mode); `tool_response.filenames` lists files in file-name mode.

**PostToolUse, Bash:** `tool_response.stdout` and `stderr`. A command that fails fires `PostToolUseFailure` (with `error: "Exit code 1"`) instead, so the after-write check runs only for writes that ran.

**Output.** All three work, and their text reached the model:
- additional context: `{"hookSpecificOutput": {"hookEventName": "PostToolUse", "additionalContext": "…"}}` (and `"SessionStart"`);
- a block: `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "…"}}`. The model saw the reason as the tool's error and retried.

## Verified in a session

In the Claude Code VS Code extension (2026-12-06), in a session on this repository with the adapter installed: `head -n 20 openspec/architecture/core.md` through the Bash tool added the context of lines 1–20 (`core.state` and its ancestor `core`).

On a scratch project with `openspec-arch init --adapter claude-code`, in Claude Code 2.1.263 (`claude -p`, Haiku):
- **Reading an architecture file adds context.** After reading lines 10–15 of `openspec/architecture/runstate.md`, the model quoted the added context: the governing text of `runstate.publication` and of its ancestor `runstate`, with notices that both were unaccepted (the scratch project had no acceptance records).
- **`openspec-arch accept` asks for permission.** With `--allowedTools "Bash(openspec-arch:*)"`, `openspec-arch accept runstate --decision test` was stopped for permission (in print mode, which can't prompt, that is a denial), and nothing was written. `openspec-arch index` under the same allowance ran without asking.

**Unverified:** whether permission modes that skip prompts (`--dangerously-skip-permissions`, or a permission mode that allows everything) bypass the `ask` rule. Assume they may: the rule, like the terminal requirement, is a safeguard against mistakes, not a security boundary.

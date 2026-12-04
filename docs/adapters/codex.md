# Codex

Codex has hooks close to Claude Code's, configured in `hooks.json` (`~/.codex/hooks.json`, or per project in `.codex/hooks.json` with `[features] hooks = true` in `.codex/config.toml`; each hook is trusted by hash), and reads `AGENTS.md` and skills in `.agents/skills/`. `openspec-arch init` installs the skills and the managed block, so Codex agents get the rules without an adapter. No adapter is shipped for it yet: each behavior below maps to a hook that runs the same CLI commands as the Claude Code adapter.

| Behavior | Codex mechanism |
|---|---|
| Session start | `SessionStart` hook running `openspec-arch prime`; its output as `hookSpecificOutput.additionalContext` |
| After compaction | `SessionStart` for a compacted or cleared session (the source values must be checked), or `PostCompact` (whether it can add context is unchecked): `openspec-arch session <id> --compacted`, then `prime` |
| Read of an architecture file | Codex reads files through its shell tool (`Bash`), not a Read tool, so there is no line range to map: falls back to the skills, which tell the agent to run `openspec-arch context <id>` |
| Search | `PostToolUse` matcher `Bash`: the command's output to `openspec-arch context --search-output -`, as `additionalContext` |
| Bead write, before | `PreToolUse` matcher `Bash` on `bd create`/`bd update`: `permissionDecision: "deny"` once with the cited governing text. With `hooks: {beadWrites: after}` in `openspec/arch.yaml`, don't block |
| Bead write, after | `PostToolUse` matcher `Bash` on the same commands: cited IDs that don't resolve (and the text, when not blocking) |
| Acceptance permission | `PreToolUse` on `openspec-arch accept` with `permissionDecision: "ask"`, or a `PermissionRequest` hook (which runs only when Codex would ask anyway); and `accept` needs an interactive terminal |
| Failures | After a tool runs, a note as `additionalContext`; before it runs, exit 0 with no output so the tool proceeds |
| Active change | `openspec-arch use <change> --session <id>`, with the payload's session ID |

**Verified** in Codex 0.163.0, from the installed binary and the user's working `hooks.json`: the events `SessionStart`, `PreToolUse`, `PostToolUse`, `PreCompact`, `PostCompact`, `PermissionRequest`, `UserPromptSubmit`, `Stop`, `SubagentStart`, `SubagentStop` and `SessionEnd`; the `Bash` matcher for the shell tool; the output fields `hookSpecificOutput`, `additionalContext`, `permissionDecision` (including `deny` and `ask`) and `permissionDecisionReason`; and per-hook trust.

**Not verified:** the values `SessionStart` sends as its source (the binary doesn't show them; the user's matcher `startup|resume|clear|compact` proves nothing; Beads' project hooks use `startup|resume|clear` for `SessionStart` and `manual|auto` for `PreCompact` and `PostCompact`, which suggests compaction is reported through those events rather than as a `SessionStart` source), whether `PostCompact` can add context, and the payload fields (`session_id` and `tool_response` appear in the binary, but not confirmed in hook payloads). An adapter must capture real payloads first, as task 10.1 did for Claude Code.

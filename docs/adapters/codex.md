# Codex

Codex has hooks close to Claude Code's, configured in `hooks.json` (`~/.codex/hooks.json` for the user; trusted per hook), and reads `AGENTS.md` and skills in `.agents/skills/`. `openspec-arch init` installs the skills and the managed block, so Codex agents get the rules without an adapter. No adapter is shipped for it yet: each behavior below maps to a hook that runs the same CLI commands as the Claude Code adapter.

| Behavior | Codex mechanism |
|---|---|
| Session start | `SessionStart` hook (matcher `startup\|resume`) running `openspec-arch prime`; its output as `hookSpecificOutput.additionalContext` |
| After compaction | `SessionStart` with `compact` (or `PostCompact`): `openspec-arch session <id> --compacted`, then `prime` |
| Read of an architecture file | Codex reads files through its shell tool (`Bash`), not a Read tool, so there is no line range to map: falls back to the skills, which tell the agent to run `openspec-arch context <id>` instead |
| Search | `PostToolUse` matcher `Bash`: the command's output to `openspec-arch context --search-output -` |
| Bead write, before | `PreToolUse` matcher `Bash` on `bd create`/`bd update`: deny once with the cited governing text (`permissionDecision: "deny"`) |
| Bead write, after | `PostToolUse` matcher `Bash` on the same commands: cited IDs that don't resolve |
| Acceptance permission | No equivalent of Claude Code's `ask` rule was checked; `accept` still needs an interactive terminal, which Codex's shell tool doesn't have |
| Failures | Hooks run as separate processes; a failing hook must exit 0 and print nothing (or a note) so the tool call proceeds |
| Active change | `openspec-arch use <change> --session <id>`, with Codex's session ID from the hook payload |

**Verified** in Codex 0.163.0, from the installed binary and a working `hooks.json`: the events `SessionStart` (sources `startup`, `resume`, `clear`, `compact`), `PreToolUse`, `PostToolUse`, `PreCompact`, `PostCompact`, `UserPromptSubmit` and `Stop`; the `Bash` matcher for the shell tool; and the output fields `hookSpecificOutput`, `additionalContext` and `permissionDecision`. **Not captured:** the exact payload fields (the session ID's field name, where the shell output appears), which an adapter must check first, as task 10.1 did for Claude Code.

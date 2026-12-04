# Antigravity

Antigravity reads `AGENTS.md` and `GEMINI.md`, rules in `.agents/rules/*.md`, and skills in `.agents/skills/`, so `openspec-arch init` gives its agents the rules and skills without an adapter. Recent versions also have lifecycle hooks in `hooks.json` (`.agents/hooks.json`). They cover session start, blocking, and adding steps before each model call, but a `PostToolUse` hook can't add context: it doesn't receive the tool's result, and can only replace it. No adapter is shipped for it yet.

| Behavior | Antigravity mechanism |
|---|---|
| Session start | `SessionStart` hook returning `{"injectSteps": [{"systemMessage": {"systemMessage": "<openspec-arch prime output>"}}]}` (whether it also fires on resume isn't documented) |
| After compaction | No compaction event. A `PreInvocation` hook (before each model call, also able to return `injectSteps`) could add `prime` again when the session's ledger is empty; otherwise the skills tell the agent to run `openspec-arch prime` |
| Read of an architecture file | `PostToolUse` can't add context. Falls back to the skills and the CLI (`openspec-arch context <id>`, `context --file`). A candidate, unverified: a `PreInvocation` hook reading the last tool call from the transcript (`transcriptPath`) and injecting its context |
| Search | Falls back to the skills and the CLI (`openspec-arch context --search-output`), with the same candidate |
| Bead write, before | `PreToolUse` with matcher `run_command` on `bd create`/`bd update`: `{"decision": "deny", "reason": "<cited governing text>"}` once. With `hooks: {beadWrites: after}` in `openspec/arch.yaml`, don't block |
| Bead write, after | Falls back to the CLI: the agent runs `openspec-arch context --bead <id>` |
| Acceptance permission | `PreToolUse` on `run_command` for `openspec-arch accept`: `{"decision": "force_ask"}`; and `accept` needs an interactive terminal |
| Failures | Hooks have a timeout (30 s by default). Recommended (the documentation doesn't say what a failing hook does): print `{}` so the tool call proceeds; there is no way to add a note after a tool runs |
| Active change | `openspec-arch use <change> --session <conversationId>` |

Without hooks (older versions, or with hooks disabled), every behavior falls back to the skills and the CLI.

**Verified** from the hook documentation built into the Antigravity CLI (`agy` 1.5.23), and its strings for `AGENTS.md`, `GEMINI.md`, `.agents/rules` and `.agents/skills`: `hooks.json` with named hooks; the events `SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation` and `Stop`; camelCase payloads with `conversationId`; `PreToolUse` decisions `allow`, `deny`, `ask` and `force_ask` with a `reason`; `PostToolUse`'s `overwriteResult`; and `injectSteps` from `SessionStart` and `PreInvocation`.

**Verified in the IDE** from a working project hook: the Antigravity IDE runs the same `.agents/hooks.json`. That hook primes Beads at session start: a named hook whose `SessionStart` lists command handlers directly (`{"beads": {"SessionStart": [{"type": "command", "command": "python3 ./hooks/beads-prime.py", "timeout": 30}]}}`), takes the repository root from the payload's `workspacePaths[0]` (falling back to `cwd`), and prints `{"injectSteps": [{"systemMessage": {"systemMessage": "<output>"}}]}`, or `{"injectSteps": []}` when there is nothing to add. An openspec-arch session-start hook takes the same shape with `openspec-arch prime`.

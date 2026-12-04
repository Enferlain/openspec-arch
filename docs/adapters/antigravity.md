# Antigravity

Antigravity reads `AGENTS.md` and `GEMINI.md`, rules in `.agents/rules/*.md`, and skills in `.agents/skills/`, so `openspec-arch init` gives its agents the rules and skills without an adapter. Recent versions also have lifecycle hooks in `hooks.json` (`.agents/hooks.json`). They cover session start and blocking, but **not adding context after a tool runs**: a `PostToolUse` hook doesn't receive the tool's result and can only replace it. No adapter is shipped for it yet.

| Behavior | Antigravity mechanism |
|---|---|
| Session start | `SessionStart` hook returning `{"injectSteps": [{"systemMessage": {"systemMessage": "<openspec-arch prime output>"}}]}` |
| After compaction | No compaction event: falls back to the skills, which tell the agent to run `openspec-arch prime` again |
| Read of an architecture file | No tool hook can add context after a read (`PostToolUse` only replaces results, without seeing them): falls back to the skills and the CLI (`openspec-arch context <id>`, `context --file`) |
| Search | Falls back to the skills and the CLI (`openspec-arch context --search-output`), for the same reason |
| Bead write, before | `PreToolUse` with matcher `run_command` on `bd create`/`bd update`: `{"decision": "deny", "reason": "<cited governing text>"}` once |
| Bead write, after | Falls back to the CLI: the agent runs `openspec-arch context --bead <id>` |
| Acceptance permission | `PreToolUse` on `run_command` for `openspec-arch accept`: `{"decision": "force_ask"}`; and `accept` needs an interactive terminal |
| Failures | Hooks have a timeout (30 s by default); a failing hook should print `{}` so the tool call proceeds |
| Active change | `openspec-arch use <change> --session <conversationId>` |

Without hooks (older versions, or with hooks disabled), every behavior falls back to the skills and the CLI.

**Verified** from the hook documentation built into the Antigravity CLI (`agy` 1.5.23): `hooks.json` with named hooks; the events `SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation` and `Stop`; camelCase payloads with `conversationId`; `PreToolUse` decisions `allow`, `deny`, `ask` and `force_ask` with a `reason`; `PostToolUse`'s `overwriteResult`; and `SessionStart`'s `injectSteps`. **Not verified:** whether the Antigravity IDE (1.107.0) runs the same hooks as the CLI.

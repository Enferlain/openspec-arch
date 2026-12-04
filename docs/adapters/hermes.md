# Hermes

Hermes Agent runs shell-script hooks declared under `hooks:` in `~/.hermes/config.yaml` (each command allowed on first use), and supports skills and plugins. `openspec-arch init` installs the skills and the managed block. No adapter is shipped for it yet: hooks would call the CLI for each behavior.

| Behavior | Hermes mechanism |
|---|---|
| Session start | `pre_llm_call` hook returning `{"context": "<openspec-arch prime output>"}`, guarded so it adds `prime` once per session |
| After compaction | No compaction event was found; falls back to the skills, which tell the agent to run `openspec-arch prime` again |
| Read of an architecture file | `post_tool_call` with a matcher for the read tool; whether its output can add context is unverified, so this falls back to the skills (`openspec-arch context <id>`) until checked |
| Search | `post_tool_call` for search and shell tools, under the same caveat; otherwise the skills |
| Bead write, before | `pre_tool_call` on a shell command running `bd create`/`bd update`; whether it can block with a reason is unverified, so it falls back to the skills' rule to get context with `openspec-arch context --bead` |
| Bead write, after | `post_tool_call` for the same command, under the same caveat |
| Acceptance permission | No permission rule mechanism was checked; `accept` needs an interactive terminal |
| Failures | Hooks have timeouts (`hermes hooks doctor` checks them); a failing hook should exit 0 with no output |
| Active change | `openspec-arch use <change> --session <id>`, if the payload carries a session ID |

**Verified** with Hermes Agent (build 2026.9.24): `hermes hooks` manages shell hooks with matchers and timeouts; the events include `pre_tool_call`, `post_tool_call`, `pre_llm_call` and `subagent_stop`; and `pre_llm_call` accepts `{"context": "…"}` (shown by `hermes hooks test pre_llm_call`). **Not verified:** what `pre_tool_call` and `post_tool_call` may return (to block, or to add context), and the payload fields. Checking them means adding a test hook to `~/.hermes/config.yaml`.

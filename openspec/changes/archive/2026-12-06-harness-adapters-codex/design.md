## Context

The Claude Code adapter (`src/adapters/claude-code/index.ts`) mixes two things: the policy (what context to add after a read or a search, the one-time bead-write block, the session ledger) and Claude Code's payload and output format (`session_id`, `tool_input.file_path`, `hookSpecificOutput`). Adding Codex by copying it would put the policy in two places, against §core. The incident replay also showed agents reading architecture with `cat` in Bash, which the adapter treats only as search output, so the read hook never fired. Codex has no read tool at all: it reads through its shell.

What was known before this change about Codex 0.163.0 came from its binary and the user's working `~/.codex/hooks.json` (docs/adapters/codex.md): the events `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PreCompact`, `PostCompact`, `PermissionRequest`, `Stop`; a `Bash` matcher for the shell tool; output through `hookSpecificOutput` with `additionalContext`, `permissionDecision` and `permissionDecisionReason`; project hooks in `.codex/hooks.json`, trusted by hash; the `hooks` feature stable and on. Captured on 2026-12-06 with `codex exec` in a scratch project, with recording and responding hooks: on 0.163.0 (model `gpt-6.1-terra`; that client is too old for `gpt-6.2-sol`), then on 0.174.0 with `gpt-6.2-sol` after the user updated the standalone CLI. The payloads have the same shape on both:

- Every payload has `session_id`, `cwd`, `hook_event_name`, `model`, `permission_mode` and `transcript_path`; tool events add `turn_id`, `tool_name`, `tool_input` and `tool_use_id`. The session ID stays the same across resume and compaction.
- `SessionStart` has `source`: `startup`, `resume`, and `compact` after each compaction (after `PreCompact` and `PostCompact`, which carry `trigger: "auto"`).
- The shell tool is `Bash` with `tool_input.command`. Unlike Claude Code, `tool_response` is a plain string of the command's output, and a failed command still fires `PostToolUse`, with the error text as its output (there is no failure event).
- Edits arrive as `apply_patch`, with the patch text in `tool_input.command` (not used yet; for bead oj5).
- `additionalContext` from `SessionStart` and `PostToolUse`, and `permissionDecision: "deny"` with its reason from `PreToolUse`, all reach the model; a denied command retried by the agent runs.
- Codex stores hook trust in `config.toml` under `hooks.state."<hooks file>:<event>:<group>:<hook>"`.

## Goals / Non-Goals

**Goals:**
- One core for every adapter, with translators that only map payloads and outputs.
- Read context for architecture files read through the shell, in Claude Code and Codex.
- A Codex adapter for the CLI and the VS Code extension, built and tested on captured payloads.
- Several adapters in one project.
- The friction principle proposed as architecture.

**Non-Goals:**
- Antigravity, OMP, OpenCode and Hermes adapters (later changes; the core is shaped so they fit).
- Context for code files and edit hooks (bead oj5); the core gets no edit event yet.
- Agent-run acceptance and the user-prompt capture it may use (beads adn.1, adn.4). The core doesn't reserve an event it has no use for yet; adding one later touches only the core and the translators.
- Dropping the Claude Code `ask` rules (adn.1, with the `§core.authority` overlay).

## Decisions

### 1. A core of harness-neutral events

`src/adapters/core.ts` takes events and returns results:

| Event | Data |
|---|---|
| session start | session, source (`startup`, `resume`, `compact`, `clear`) |
| before shell | session, command |
| after shell | session, command, output |
| after read | session, path, line range |
| after search | session, `path:line:` output or file names |

A result is "add this text", "deny with this reason" or nothing. The core owns everything the Claude Code adapter decides today: project loading with the 10-second limit, the active change, the session ledger, deduplication, the bead-write block and the failure note. All parsing and policy stays in the CLI (§core); translators read fields and write the harness's output format.

*Alternative:* a generic hook protocol that harnesses call directly. Rejected: harnesses send their own payloads, so a translation step exists either way, and keeping it in the CLI keeps it tested.

### 2. Shell reads

The bead-write tokenizer becomes a splitter for simple commands, shared by bead detection and read detection. A simple command reads an architecture file when it is one of these, with the file under `openspec/architecture/` or a change's `architecture/`:

| Form | Lines |
|---|---|
| `cat F…`, `less F`, `bat F`, `nl F` | whole file |
| `head F`, `head -n N F`, `head -N F` | 1 to N (default 10) |
| `tail F`, `tail -n N F` | last N (default 10) |
| `sed -n 'A,Bp' F`, `sed -n 'Ap' F` | A to B |

Output redirections (`>`, `>>`) and their targets are not file arguments, so `cat > F` is not a read. Anything else stays silent: a missed read costs context, a wrong one would mislead. `git show <rev>:<path>` is excluded because it reads a past revision, and context shows current text. A command that both reads and prints `path:line:` hits gets both, deduplicated by the ledger. The hook budget and `Omitted (mandatory)` apply as for the Read tool.

### 3. Codex translator

`openspec-arch hook codex <event>` for `SessionStart`, `PreToolUse` and `PostToolUse`. Codex's output format is Claude Code's, so the translators share output code; payload mapping stays separate per harness, so one harness can change without affecting the other. Compaction works as in Claude Code: `SessionStart` with `source: compact` clears the session's ledger, then primes. Shell output is read from the `tool_response` string. Because a failed command also fires `PostToolUse`, the after-write check runs for a `bd` write that failed too; it only reports cited IDs that don't resolve, so that costs at most a redundant note.

### 4. Installing for Codex

`init --adapter codex` merges `SessionStart`, `PreToolUse` (`Bash`) and `PostToolUse` (`Bash`) entries into `.codex/hooks.json` the way the Claude Code installer treats `.claude/settings.json`: entries recognized by their command are replaced, everything else is kept, and a file that isn't a JSON object is refused with the reason. Codex trusts project hooks by hash, so `init` says that Codex will ask the user to trust them once; the command strings stay fixed across versions so an upgrade doesn't ask again unless they change. Skills already go to `.agents/skills/`, which Codex reads. No `config.toml` change: `hooks` is stable and on in 0.163.0.

### 5. Several adapters

`--adapter` is repeatable. `init --check` and `status` report each adapter found in the project (Claude Code by its settings entries, Codex by its hooks file entries).

### 6. Surfaces

The Codex VS Code extension bundles its own Codex (0.173.0-alpha on 2026-12-06), separate from the standalone CLI, so the two surfaces can run different versions at the same time. The Claude Code and Codex VS Code extensions are expected to run the same hook configuration as their CLIs. That is checked with the same recording hook in a session the user drives (tasks 1.2, 1.3), since an IDE session can't be scripted the way `claude -p` and `codex exec` can. A surface that differs is handled in its translator and documented.

### 7. No acceptance prompt for Codex

The Claude Code adapter's `ask` rule for `accept` isn't copied to Codex. `accept` already refuses without an interactive terminal (§core.authority), and §principles.friction (proposed here) rules out prompts as the safeguard. The decision-lifecycle change replaces both.

### 8. Payload drift for every adapter

Each translator has its `CHECKED_AGAINST` version and reports a missing field once per tool per session, as the Claude Code adapter does now. The constants feed the compatibility doc later (bead ztg.18).

### 9. The principle rides along

§principles.friction is proposed in this change (architecture.md) because the adapters are its first consumers. After the maintainer accepts it, `openspec/arch.yaml` lists it as a principle. Agents never run `accept`.

## Risks / Trade-offs

- **The VS Code surfaces are unverified.** The captures come from the CLI; tasks 1.2 and 5.2 check the Codex extension in a session the user drives. Scripted captures skip hook trust with `--dangerously-bypass-hook-trust`, which an agent uses only with the user's permission.
- **Shell parsing is partial by design.** Only simple forms are recognized; pipelines, subshells and scripts get no read context. The skills still tell agents to run `openspec-arch context`.
- **A hook on every shell call costs time.** Each `Bash` call in Codex starts the CLI. The cached path is about 300 ms (§core.hooks); task 5.4 measures it for shell reads.
- **Re-trust after changes.** Codex asks the user to trust a hook again when anything in its entry changes, even its label (seen in the VS Code extension). A release that changes the entries must say so.
- **Other tools' hooks run beside ours.** Order between hooks isn't guaranteed; ours only add context or block bead writes, so they don't depend on order.

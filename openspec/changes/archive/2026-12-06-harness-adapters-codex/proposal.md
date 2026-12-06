## Why

openspec-arch is meant for anyone, and the people using it work in several harnesses, but only Claude Code has an adapter. The incident replay also showed that Claude Code's adapter misses the way agents actually read architecture: through the shell (`cat`, `sed`), which it treats only as search output. Codex reads every file through its shell, so the same gap would make a Codex adapter useless for reads.

## What Changes

- A harness-neutral hook core in the CLI: each harness's payloads are translated into the same small set of events (session start, shell command before and after, read, search output), and the core decides what context to add or what to block. Adapters become thin translators.
- Context for architecture files read through simple shell commands (`cat`, `head`, `tail`, `sed -n 'a,bp'`, `less`, `bat`, `nl`), for Claude Code's Bash tool and Codex's shell alike.
- The Claude Code adapter moves onto the core with no change to what it installs or how it behaves, apart from gaining shell reads.
- A Codex adapter: `openspec-arch hook codex <event>` and `openspec-arch init --adapter codex`, which merges its hooks into `.codex/hooks.json` and keeps every other hook. It is built from payloads captured from the Codex CLI (0.163.0 and 0.174.0, identical in shape) and checked in the VS Code extension, which bundles its own Codex.
- `init` accepts more than one adapter (`--adapter claude-code --adapter codex`), and `init --check` reports each installed adapter.
- When a harness's payload lacks the fields an adapter reads, the adapter says so once per tool per session, naming the version it was checked against (as the Claude Code adapter already does), for every adapter.
- The friction principle and its defaults, proposed as a principle (`§principles.friction`) for the maintainer to accept, so that agents receive it as architecture instead of finding it in a memory.

## Capabilities

### New Capabilities

- (none)

### Modified Capabilities

- `harness-adapters`: a shared core for every adapter; shell reads; the Codex adapter; payload drift reported by every adapter; documentation for the harnesses still without one.

## Architecture

- Relies on §core (one CLI holds all parsing and policy; no LLM calls) and §core.hooks (adapters fail open; the bead-write block is the only one they make). Neither changes: the core keeps all policy in the CLI, and Codex gets the same single block.
- Leaves §core.authority as it is. Codex gets no permission rule for `accept`, since the terminal requirement already stops agents and the friction principle rules out new prompts; agent-run acceptance is the decision-lifecycle change (beads adn.1, adn.4).
- Adds §principles.friction in a new document, `principles.md` (see architecture.md).

## Impact

- Code: `src/adapters/` (new core, Claude Code translator, new Codex translator), `src/cli/commands/hook.ts`, `src/setup/` (Codex hooks file, several adapters in `init` and `init --check`).
- Tests: `tests/adapters/` with captured Codex payloads under `tests/fixtures/codex/`; Claude Code fixtures gain captured Bash reads.
- Docs: `docs/adapters/codex.md` rewritten for the built adapter, `docs/adapters/claude-code.md` (shell reads), README.
- Users: Codex asks the user to trust project hooks once; the docs and `init`'s output say so.
- No change to file formats, records or the ledger.

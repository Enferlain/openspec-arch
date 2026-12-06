## 1. Captured payloads

- [x] 1.1 Codex CLI: in a scratch Git project, trust a recording hook for every Codex event (the user trusts it once in an interactive Codex session; never bypass trust), then drive `codex exec` through a session start, a resume, `cat`/`sed -n`/`head` reads, a grep, a command mentioning `bd create`, a file edit and a compaction. Save the payloads, project paths replaced by `<project>`, under `tests/fixtures/codex/`. Check with returning hooks that `additionalContext` at `SessionStart` and `PostToolUse`, and `permissionDecision: "deny"` at `PreToolUse`, reach the model. Record what's verified in `docs/adapters/codex.md` (§spec:harness-adapters/codex-adapter-events)
- [x] 1.2 Codex VS Code extension: the user opens the scratch project with the recording hook and sends one prompt that reads and greps an architecture file; compare its payloads with 1.1 and record any difference (§spec:harness-adapters/codex-adapter-events)
- [x] 1.3 Claude Code: capture `Bash` payloads for `cat`, `sed -n` and `head` reads with `claude -p` into `tests/fixtures/claude-code/`, and check with the user that the VS Code extension runs the project's hooks (§spec:harness-adapters/claude-code-adapter-events)

## 2. Shared core and shell reads

- [x] 2.1 Move the policy out of `src/adapters/claude-code/index.ts` into `src/adapters/core.ts`: events, results, project loading with its time limit, active change, ledger, deduplication, the bead-write block and the failure note. Existing Claude Code adapter tests pass unchanged (§core, §core.hooks, §spec:harness-adapters/shared-hook-core, §spec:harness-adapters/adapters-only-call-the-cli)
- [x] 2.2 Turn the bead-write tokenizer into a simple-command splitter used by bead detection and shell-read detection; recognize the forms in design decision 2, with unit tests for each form, redirections, pipelines, quoting and non-reads (§spec:harness-adapters/context-for-shell-reads)
- [x] 2.3 Claude Code translator on the core, with shell reads after `Bash`; tests on the 1.3 payloads, including deduplication against an earlier Read of the same lines (§spec:harness-adapters/claude-code-adapter-events, §spec:harness-adapters/context-for-shell-reads)

## 3. Codex adapter

- [x] 3.1 Codex translator and `openspec-arch hook codex <event>`; tests on the 1.1 fixtures for session start, compaction, shell reads, search output, and bead writes blocked once and checked after (§spec:harness-adapters/codex-adapter-events, §spec:harness-adapters/bead-writes-get-governing-text-before-they-land, §core.hooks)
- [x] 3.2 A failure or timeout in a Codex hook becomes a note after a tool runs, and nothing before it; test both (§core.hooks, §spec:harness-adapters/adapter-failures-do-not-block-work)
- [x] 3.3 Payload drift: each translator has its `CHECKED_AGAINST` (Codex 0.174.0) and reports a missing field once per tool per session; test with a fixture whose field was removed (§spec:harness-adapters/payload-drift-is-reported)

## 4. Setup

- [x] 4.1 `init --adapter codex` merges the hooks into `.codex/hooks.json`, keeps other tools' hooks, refuses a file that isn't a JSON object, is idempotent, and tells the user Codex will ask to trust the hooks; tests with the user's hooks file shape (other tools' entries, matchers, timeouts) (§spec:harness-adapters/codex-adapter-events)
- [x] 4.2 `--adapter` repeatable; `init --check` and `status` report each installed adapter; tests for both adapters together and for an outdated Codex entry (§spec:harness-adapters/several-adapters-in-one-project)

## 5. Verified in real sessions

- [x] 5.1 Codex CLI on a scratch project with the adapter installed and trusted: `prime` reaches the session, a `sed -n` read of an architecture file adds context, a `bd create` citing unseen governing text is blocked once; record the evidence in `docs/adapters/codex.md` (§spec:harness-adapters/codex-adapter-events)
- [x] 5.2 The same three checks in the Codex VS Code extension, in a session the user drives (§spec:harness-adapters/codex-adapter-events)
- [x] 5.3 Claude Code: a `head` read through Bash adds context with `claude -p`, and in the VS Code extension with the user (§spec:harness-adapters/claude-code-adapter-events)
- [x] 5.4 Measure a cached shell-read hook on the sd-scripts measurement checkout; it stays within about 300 ms (§core.hooks)

## 6. Docs, principle and archive check

- [x] 6.1 `docs/adapters/codex.md` describes the built adapter (install, trust, events, what's verified per surface); `docs/adapters/claude-code.md` gains shell reads; README lists `--adapter codex`; `tests/docs/examples.test.ts` passes (§spec:harness-adapters/codex-adapter-events, §spec:harness-adapters/documented-adapters-for-other-harnesses)
- [x] 6.2 Ask the maintainer to accept §principles.friction (agents never run `accept`). Once accepted, add `openspec/arch.yaml` listing `principles` under `principles`, run `openspec-arch validate`, and point the bd memory `openspec-arch-friction-principle` at the ID (§principles.friction)
- [x] 6.3 `openspec-arch validate` and `openspec-arch archive-check harness-adapters-codex` pass; close beads u3a (Codex and Claude Code part; leave it open for the remaining harnesses or split it), ztg.21 and k3p (§core)

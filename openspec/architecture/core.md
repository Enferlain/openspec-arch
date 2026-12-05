---
id: core
---
# openspec-arch core

The rules every part of openspec-arch keeps, from the build change's design (Goals, Non-Goals, D4 and D7).

## What holds

- One CLI holds all parsing and policy. Hooks, skills and CI call it and contain none of their own.
- No server, database, embeddings or LLM calls. Given the same repository snapshot, analysis is deterministic; what is read live (Beads data, a code-evidence provider) and timestamps can vary between runs, and is reported as such.

## Durable state
<!-- id: core.state -->

### What holds

- All durable state openspec-arch owns is Git-tracked, deterministic YAML or Markdown in the repository. Live Beads data is not openspec-arch's state: it is read, and written only through `bd`.
- Everything else openspec-arch keeps (parse and code-scan caches, session ledgers, locks) lives under the Git directory and can be deleted and rebuilt. A transaction journal is the exception while it exists: it is what restores an interrupted write, so it must not be deleted until that recovery has run.

## Snapshots
<!-- id: core.snapshots -->

### What holds

- Every command reads the repository from one consistent snapshot: the working tree, the index or a revision. What it reports about the repository, and every check it makes on it, is about that snapshot.
- Live external data (Beads, a code-evidence provider) is not part of a snapshot; findings that depend on it say so.

## Writes
<!-- id: core.writes -->

### What holds

- Detecting is read-only. Only explicit commands write, each to its own files: `accept`, `review`, `triage`, `editorial`, `seen`, `mv`, `overlay`, `withdraw`, `validate --fix`, `maintain --report` (proposed findings), `maintain --apply` (beads), `review --bead` (bead metadata), `migrate rewrite-legacy`, `init`, `generate` and `git-hooks install`. `archive-check` checks, and removes reconciled overlays (identical to the accepted text), carrying their reviews over.
- A write that changes several files (`accept`, `withdraw`, `mv`, `archive-check`, `migrate rewrite-legacy`) is one transaction: everything is written or nothing is, and an interrupted one is restored before the next command runs.

## Authority
<!-- id: core.authority -->

### What holds

- Only the maintainer accepts governing text, at an interactive terminal. Agents propose changes as overlays in OpenSpec changes and never run `accept`.

## Hooks
<!-- id: core.hooks -->

### What holds

- Agent-context hooks (the harness adapters) fail open: they answer within their time limit or step aside with a note, and never block work, except the deliberate one-time block of a bead write citing governing text the session hasn't been shown.
- The pre-commit hook is the opposite: it blocks a commit whose staged snapshot doesn't validate, on purpose.
- A cached `context --file` takes about 300 ms or less on a repository the size of sd-scripts.

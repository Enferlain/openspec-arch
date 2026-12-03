---
name: openspec-arch-maintain
description: Keep architecture consistent after governing text changed - review suspect relationships, triage changed principles, and record outcomes. Use when openspec-arch status, validate or prime report suspect, unreviewed, escalated or triage obligations, or when asked to review or maintain architecture.
allowed-tools: Bash(openspec-arch:*)
license: Apache-2.0
compatibility: Requires the openspec-arch CLI.
metadata:
  author: openspec-arch
  version: "1.0"
---

When governing text changes, everything relying on it may need another look. Editing a document never
counts as reviewing it: only a recorded review clears an obligation.

## See what is open

```sh
openspec-arch status
```

## Review a consumer

```sh
openspec-arch review <consumer>        # its dependencies, what changed (a diff where available), beads
```

Decide for each open relationship whether the consumer still holds against the current text, then record
it with the command `review` printed (it carries an `--expect` token for the state you saw). That command
records every open relationship with one outcome; when they differ, record each separately with
`--dependency <id>`, using the token from the latest `review`:

- `--outcome unchanged`: it still holds as written.
- `--outcome revised`: you changed the consumer to fit. Its governing text is then edited, so if it is
  accepted architecture, the change goes through an overlay (the `openspec-arch-design` skill) or, for
  rewording only, an editorial entry.
- `--outcome deferred --obligation <bead>`: real work remains; the bead carries it.
- `--outcome escalated`: the texts conflict and someone has to decide. Say so to the user.

Give a reason that a later reader can check. If the write is refused as stale, something changed while
you were looking: run `review` again.

## Triage a principle

A changed principle doesn't make every consumer suspect; it opens one triage:

```sh
openspec-arch triage <principle>       # consumers reviewed against older text
```

Name the consumers the change actually affects (`--affected a,b`) or `--none`, with a reason. Those named
become suspect and are reviewed as above. In a change that rewords a principle, triage there with
`--change <c>`.

## Rules

- Never edit text just to make a finding go away.
- Never run `openspec-arch accept`; acceptance is the maintainer's.
- Instruction files enrolled under `instructions:` in `openspec/arch.yaml` are consumers too
  (`openspec-arch review file:<path>`); a file that isn't enrolled has nothing to review. Blocks generated
  from architecture are rebuilt with `openspec-arch generate`, not edited by hand.

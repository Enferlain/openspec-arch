---
name: openspec-arch-maintain
description: Keep architecture consistent after governing text changed - review suspect relationships, triage changed principles, record outcomes, turn findings into beads, reconcile beads with what they cite, and review areas from a package. Use when openspec-arch status, validate, prime or context report suspect, unreviewed, escalated, triage or bead-baseline notices, or when asked to review or maintain architecture.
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

## Beads that cite changed text

`openspec-arch context --bead <id>` notes each reference whose governing text changed since the bead was
written or last reconciled (`bead-baseline`). Read the diff it gives, update the bead if its plan no longer
fits, then record it:

```sh
openspec-arch review --bead <id>       # what it cites, against its baselines, with the current text and a token
```

Check the bead against the text shown, then record with the command it prints (`--expect <token>`); if the
text changed in between, recording is refused and you look again. Add `--change <c>` when the bead works on a
change's proposed text. Updating a bead's status or notes never counts as reconciling it, and nothing can be
recorded while the bead cites something that doesn't resolve.

## Findings to beads

```sh
openspec-arch maintain            # dry run: what it would create or update
```

It needs bd. Show the user the dry run. `openspec-arch maintain --apply` (with `--apply` first, so harnesses can ask for it) writes the beads (one per finding; running it
again updates them), so run it only when the user asks for it or the project's instructions say to.

## Review an area for deeper problems

```sh
openspec-arch maintain --package <area|id>
```

It takes an accepted ID (and covers everything below it); `--budget <tokens>` makes it smaller. Read the
package and report contradictions, outdated explanations, violations and structural
opportunities, as the package's instructions say, with `openspec-arch maintain --report <file>` (or `-` for stdin). Report
only what the package's text supports, with evidence. Reports are proposals: never edit architecture
because of one.

## Rules

- Never edit text just to make a finding go away.
- Never run `openspec-arch accept`; acceptance is the maintainer's.
- Instruction files enrolled under `instructions:` in `openspec/arch.yaml` are consumers too
  (`openspec-arch review file:<path>`); a file that isn't enrolled has nothing to review. Blocks generated
  from architecture are rebuilt with `openspec-arch generate`, not edited by hand.

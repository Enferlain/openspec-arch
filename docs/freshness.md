# Freshness and review

When governing text changes, everything that relies on it may need another look. openspec-arch tracks this per relationship: a *consumer* (an architecture unit, or an enrolled instruction file) and one of its governing *dependencies* (an ID it cites inside `What holds` or lists in `requires`, or a `§spec:` requirement or capability).

Nothing is stored except by an explicit review. Every status is computed from current fingerprints and the review records, so editing a document never counts as reviewing it.

## Statuses

| Status | Meaning |
|---|---|
| `unreviewed` | No review has been recorded for this relationship |
| `current` | Neither side's governing text changed since the review |
| `suspect` | The dependency's governing text changed, the consumer's did, or both; the status says which |
| `deferred` | Reviewed as deferred, with a bead carrying the remaining work; still current otherwise |
| `escalated` | Reviewed as an architectural conflict that needs resolving |
| `unverifiable` | The review was fingerprinted by a normalizer this version can't run; review again |
| `broken` | The dependency doesn't resolve (also an error in `validate`) |

Only governing text counts. Rewording the `Design` part of a document changes nothing for its consumers; rewording its `What holds` makes every consumer suspect.

## Example

Take a project with:

```markdown
---
id: a
---
# a

## What holds

- A holds.
```

as `openspec/architecture/a.md`, and

```markdown
---
id: b
---
# b

## What holds

- B relies on §a.
```

as `openspec/architecture/b.md`. Then:

```sh
openspec-arch status
```

lists the open obligations: here, one unreviewed relationship, `b → a`.

```sh
openspec-arch review b
```

shows each of `b`'s governing dependencies with its status, where `b` cites it, the current text of the dependency, related beads, and the command to record the review. That command includes an `--expect` token for the state just shown.

```sh
openspec-arch review b --outcome unchanged --reason "b's rule holds as written" --expect <token>
```

records the review in `openspec/.arch/reviews/b.yaml`. If anything changed between showing and recording (either side's fingerprint, or the record file), the write is refused and you're told to review again. Recording locks the record file first, then reads the project and checks the token, then writes. So the fingerprints checked are the ones on disk while no other writer can touch the record. Concurrent reviews (by several agents, say) never overwrite one another: the later one waits, sees the changed record, and is refused. An edit made after the check is an ordinary later edit; the new record holds the fingerprints that were shown, so that edit makes the relationship suspect again. Without `--dependency <id>`, every open relationship of the consumer is recorded.

Outcomes:
- `revised`: the consumer was changed to fit;
- `unchanged`: it still holds as written;
- `deferred`: needs `--obligation <bead>`, the bead carrying the work;
- `escalated`: a conflict for whoever decides the architecture.

The reviewer is taken from `OPENSPEC_ARCH_REVIEWER` (`human:<name>` or `agent:<harness>`) when set. Otherwise it's detected: an agent harness from its environment, or the Git user at an interactive terminal.

If `a`'s governing text changes later, `b → a` becomes suspect. `openspec-arch review b` then shows a diff of `a`'s governing text from the reviewed version to the current one. The reviewed version is read at the commit the review was recorded at. If the review was made on uncommitted text, the diff isn't available and the tool says so instead of guessing.

## Indirect impact

If `c` relies on `b` and `b` on `a`, a change to `a` makes `b → a` suspect. `c` is listed as an *indirect impact*, via `b`, but isn't suspect: `b`'s own contract didn't change. If reviewing `b` leads to a change in `b`'s governing text, then `c → b` becomes suspect directly. Cycles in governing dependencies are reported, not followed.

```sh
openspec-arch impact --diff
```

compares the governing text of accepted architecture with a revision (`--since`, default `HEAD`), along with the spec requirements and capabilities it cites. It lists what changed, the direct consumers, the indirect impact with its path, and other citations (code, tests, beads, explanatory text). An ID renamed through `ids.yaml` is reported as `renamed`. Its consumers are listed only if its governing text changed too, since a pure rename leaves them current. The same goes for a requirement renamed by a change archived in between. A cited requirement that's gone lists the consumers whose citation it broke. Each consumer appears once, with its shortest path, so even wide graphs are fast. It ends with discovered code evidence (changed symbols, callers, documents mentioning them) when a provider is installed, as candidates only; see [maintenance](maintenance.md#code-evidence).

Reviews survive renames as well: a record kept under an old ID or an old requirement name is found through `ids.yaml` and the requirement's rename history. A record that no longer matches any relationship is reported as an `orphaned-review` advisory.

## Principles

A principle is cited by nearly everything. Making every consumer suspect whenever one is reworded would make "suspect" meaningless. IDs listed as principles in `openspec/arch.yaml` (with everything below them) work differently:

```yaml
principles:
  - principles
```

When a principle's governing text changes, there's one **triage obligation** for it, listing the consumers reviewed against the older text. None of them becomes suspect on its own.

```sh
openspec-arch triage principles.single-writer
openspec-arch triage principles.single-writer --affected x,y --reason "only x and y write shared state" --expect <token>
```

Recording the triage clears the obligation. The consumers named as affected become suspect, to be reviewed as usual. `--none` records that none is affected.

Only a review clears a consumer's obligation. If the principle changes again before a consumer named by the last triage has been reviewed, the next triage lists it as still affected and carries it into its record (`outstanding`), whatever that triage names.

A change that rewords a principle has a triage obligation of its own, in its view, so the impact of the proposed text is decided before anyone accepts it:

```sh
openspec-arch triage principles.single-writer --change my-change
```

The record goes in `openspec/changes/<change>/.arch/triage/`. The consumers it names become suspect in the change, and are reviewed there with `review --change`. When the overlay is accepted, the triage moves to accepted architecture if it was made against the accepted text; otherwise it is dropped, and accepting opens the usual triage. Consumers still owing a review under the accepted triage stay owed either way. A change that doesn't reword the principle shows the accepted triage, once, instead of its own.

## Instruction files

Agent instruction files and READMEs restate architecture, and they're the most-read copies. Enroll them in `openspec/arch.yaml`:

```yaml
instructions:
  - AGENTS.md
  - CLAUDE.md
  - ".agents/skills/**/*.md"
```

Each enrolled file is a consumer named `file:<path>`, depending on every ID it cites:

```sh
openspec-arch review file:CLAUDE.md
```

Its records live under `openspec/.arch/reviews/files/`. Enrolled files are also listed by `openspec-arch impact <id>`, as `instruction`.

## Changes

Each active change, whether it has architecture overlays, spec deltas or both, is evaluated in its own view. That covers the change's overlay units, and the accepted consumers it inherits: if the change rewords `a`'s governing text or modifies a requirement, an accepted `b` that depends on it is suspect in that change's view. Reviews in a change live in `openspec/changes/<change>/.arch/reviews/`:

```sh
openspec-arch review b --change my-change
```

This works for changes with only spec deltas too. If the change leaves everything `b` depends on alone, there's nothing to review in it, and you're told to review `b` without `--change`.

Until the change has its own record, the accepted record applies, so an overlay that leaves a unit's governing text alone keeps that unit current. An inherited relationship whose state in the change is the same as in accepted architecture is reported once, as accepted. When the change's overlays are accepted, its reviews about them move into accepted records where they match the accepted text (see [acceptance](acceptance.md#accepting)). The rest that match, such as those of a change with only spec deltas, are kept when the archive check passes (see [archiving](acceptance.md#archiving-a-change)).

## Records

```yaml
version: 1
consumer: b
dependencies:
  a:
    slice: contract
    consumer-fingerprint: sha256:…
    fingerprint: sha256:…
    normalizer: 1
    outcome: unchanged
    reason: b's rule holds as written
    reviewer:
      kind: human
      name: Imi
    at: 2026-12-02T12:00:00Z
    commit: 1c2d…
```

- **One file per consumer, latest state only.** History is in Git.
- **Deterministic.** Keys come in a fixed order and dependencies are sorted, so the same review writes the same bytes, and reviews of different consumers never touch the same file.
- **Both sides per relationship.** Each entry holds both fingerprints as they were when that relationship was reviewed, so dependencies reviewed at different times stay independent.

## In validation

`validate` reports:
- **warnings:** suspect and escalated relationships, unverifiable reviews, principles awaiting triage, dependency cycles;
- **advisories:** deferred reviews, each consumer that was never reviewed, and review entries or triage records that no longer apply;
- **errors:** malformed or misplaced records.

Freshness findings keep their identity while the state they describe changes. A suspect relationship is the same finding whether the dependency, the consumer, or both changed, and a consumer's "never reviewed" finding stays the same as its dependencies get reviewed one by one. That's what `--since` and deduplication rely on. A change's overlay that leaves a unit's governing text alone doesn't repeat the accepted unit's findings.

To make an obligation block commits, list its finding type in `openspec/arch.yaml`. Entries that aren't finding types, and `principles` entries that aren't declared IDs, get a warning, since they'd silently do nothing:

```yaml
blocking:
  - suspect-relationship
  - principle-triage
```

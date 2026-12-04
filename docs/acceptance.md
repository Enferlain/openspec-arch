# Authority and acceptance

Governing text becomes authoritative only through an explicit, recorded acceptance. Proposals can be written, committed and discussed freely; what agents rely on is what the maintainer accepted.

## Authority

Every ID's authority is computed, never read from the document:

| Authority | When |
|---|---|
| proposed | A change's overlay declares it |
| accepted | It is in `openspec/architecture/`, and its governing fingerprint is the one its acceptance record holds, or one that record's editorial entries lead to |
| unaccepted | It is in `openspec/architecture/` without that: never accepted, or edited since |

Only governing text needs accepting (`What holds` and `requires`). Explanatory text can be edited freely; a unit without governing text has nothing to accept.

Unaccepted governing text is a validation error (`unaccepted-governing`), so the pre-commit hook and CI catch a direct edit of a guarantee. Removing a guarantee counts too, whether by deleting its `What holds` or the whole unit or document. An accepted ID that is no longer declared is an `unaccepted-removal` error until the maintainer accepts the removal with `openspec-arch accept <id> --decision <source>`, which deletes its record. There are three ways out of an unaccepted edit:
- move the edit into a change, as an overlay, and have it accepted;
- if the meaning didn't change, record it as [editorial](#editorial-entries);
- have the maintainer accept it in place.

## Starting out

Architecture written directly in `openspec/architecture/` is unaccepted until the maintainer accepts it. That covers a project's first documents, and every document when a project starts using openspec-arch, so validation and the pre-commit hook fail until then. `openspec-arch status` lists what is unaccepted. Accept several IDs in place at once, with one confirmation:

```sh
openspec-arch accept runstate runstate.publication --decision "initial architecture"
```

Content migrated from older design documents is accepted with its provenance through `accept --import <id>… --from <file>[:<from>-<to>]` (see [migration](migration.md)): the record holds `method: imported-baseline` and the source file, lines and commit, and needs no decision evidence. Naming an area imports everything in it not accepted yet.

## Overlays

A change proposes new or revised architecture under `openspec/changes/<change>/architecture/`, at the same relative path as the document it replaces. An overlay replaces the whole document in that change's view: an ID the overlay leaves out is removed there. Overlays are proposals, so their governing text never fails validation for being unaccepted.

```sh
openspec-arch overlay runstate.publication --change rework-swap
```

copies the accepted document declaring `runstate.publication` into the change and records `arch-base`: the fingerprint of everything it replaces, governing and explanatory. Edit the copy. A new document goes directly into the change's `architecture/` directory, without a base.

If the accepted document changes after the overlay was written (a detail edited, or a competing proposal accepted), the overlay **needs a rebase**: validation warns, and `accept` refuses it. Merge what changed into the overlay, then:

```sh
openspec-arch overlay runstate.publication --change rework-swap --rebase
```

records the current accepted text as the base. The base says the overlay already includes it, so merge first.

## Accepting

```sh
openspec-arch accept runstate.publication --change rework-swap --decision sd-scripts-syv.77
```

- **Whole documents.** Naming a section ID selects the overlay document containing it. The whole document is promoted.
- **What changes.** The confirmation lists every ID the document adds, changes or removes, with the governing diff, the decision, and the consumers that will need review. Nothing happens without an explicit `y`.
- **Removed IDs.** An ID the document removes that is still cited fails the acceptance, unless `ids.yaml` records it as renamed or removed. The maintainer adds that entry just before accepting: while the ID is still declared, `validate` reports the entry as an error, and acceptance removes the declaration. (Citations of a removed ID are still reported by `validate`.)
- **Without `--change`,** `accept` accepts governing text already in `openspec/architecture/`, such as a direct edit, in place.

Acceptance is one transaction:
1. Every write is computed first: the promoted documents (without `arch-base`), the removed overlays, the acceptance records and the carried-over reviews.
2. The resulting tree is validated. Any error the result would introduce aborts the acceptance, with nothing written.
3. The writes are applied under a journal of the original contents. If a write fails, every file is restored before the error is reported. If the process is interrupted, the next `openspec-arch` command in the project restores every file and says so.

Every command that writes (transactions, and the record writes of `review`, `triage`, `editorial` and `seen`) takes the same project lock. A transaction's plan is made from one snapshot, and under the lock every file it writes is first checked to be as that snapshot saw it. A plan made before another writer's change is refused, with nothing written, rather than overwriting it.

Reviews recorded in the change about the promoted IDs, whether by consumers inside the overlay or by accepted consumers reviewed in the change against the proposed text, move to `openspec/.arch/reviews/` where both fingerprints match the accepted result. The others are dropped, since they were made against other text. A [principle triage](freshness.md#principles) made in the change is carried over the same way, when it was made against the accepted text. The confirmation says which triage carries over, and which principles the acceptance leaves needing triage. Accepting one change's overlay makes other changes' overlays of the same document need a rebase.

### Only at a terminal

`accept` runs only when standard input and output are an interactive terminal, and asks for confirmation. Agent shells have no terminal, so an agent can't accept by mistake.

This is a workflow safeguard against good-faith agent mistakes. **It is not a security boundary**: anything running as you, with your Git identity, can write the same files and records. `accept --help` says the same.

## Acceptance records

`openspec/.arch/acceptance/<id>.yaml` holds the latest acceptance only; history is in Git.

```yaml
version: 1
id: runstate.publication
accepted:
  fingerprint: sha256:0000000000000000000000000000000000000000000000000000000000000000
  normalizer: 1
  decision: sd-scripts-syv.77
  approver: Imi
  method: terminal
  at: 2026-12-02T12:00:00Z
  commit: 1c2d3e4f
  provenance:
    change: rework-swap
editorial:
  - from: sha256:0000000000000000000000000000000000000000000000000000000000000000
    to: sha256:1111111111111111111111111111111111111111111111111111111111111111
    reason: split one bullet into two
    by:
      kind: agent
      harness: claude-code
    at: 2026-12-03T09:00:00Z
```

`method` is `terminal`, or `imported-baseline` for content migrated from older documents.

## Editorial entries

Rewording a guarantee without changing its meaning shouldn't need the maintainer. Agents may record it:

```sh
openspec-arch editorial runstate.publication --reason "split one bullet into two"
```

This links the accepted (or last editorial) fingerprint to the current one, so the ID stays accepted. An editorial entry never clears a review. Every consumer of the reworded text becomes suspect as usual, and `openspec-arch review` shows the editorial reason beside the change. `status` lists editorial entries until the maintainer marks them seen, at a terminal:

```sh
openspec-arch seen                        # all
openspec-arch seen runstate.publication
```

## Withdrawing

```sh
openspec-arch withdraw --change rework-swap runstate.publication
```

removes the overlay document from the change, with the change's reviews and principle triage about its IDs. It doesn't need a terminal: it never changes accepted text.

## Renaming an ID

```sh
openspec-arch mv runstate.swap runstate.publication
```

renames an accepted ID as one transaction:
- its declaration, and copies of it in overlays;
- a `renamed` entry in `ids.yaml`;
- every citation and `requires` entry in Markdown, code, tests and instruction files, each rewritten at its exact position;
- its acceptance, review and triage records (in accepted architecture and in changes), and the `principles` entry in `arch.yaml`.

It refuses when the new ID is already declared, or recorded in `ids.yaml`, and changes nothing.

Governing text whose only change is a rewritten citation stays accepted: `mv` records an editorial entry naming the rename. Review records follow the rename, so a consumer reviewed before stays current. Overlays based on the accepted text stay based on it. Bead descriptions are live state: they are rewritten only with `--beads`, after the files.

## Archiving a change

```sh
openspec-arch archive-check rework-swap
```

Run it before `openspec archive`. It fails while:
- **an overlay remains in the change.** Each must be accepted, withdrawn, or reconciled. An overlay identical to the accepted text is reconciled, and the check removes it.
- **a citation would not resolve once the change's specs are synchronized.** Accepted architecture, code and tests are resolved against the specs as they will be with the change's deltas applied, whether or not OpenSpec has synchronized them already, so citing a requirement the change removes is caught here.
- **an obligation listed as `blocking` in `openspec/arch.yaml` is open.**

When it passes, the reviews recorded in the change that match the synchronized state (including those of a change with only spec deltas, which has nothing to accept) are kept as accepted records, so they outlive the change. The change's own records go to the archive with it.

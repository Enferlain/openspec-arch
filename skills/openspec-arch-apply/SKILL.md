---
name: openspec-arch-apply
description: Implement and archive OpenSpec changes that use the arch schema, loading only the architecture and requirements each task needs. Use when applying, implementing or archiving an arch change (its .openspec.yaml says schema arch), or when openspec instructions apply names this skill.
allowed-tools: Bash(openspec-arch:*) Bash(openspec:*)
license: Apache-2.0
compatibility: Requires the openspec-arch and openspec CLIs.
metadata:
  author: openspec-arch
  version: "1.0"
---

An `arch` change can propose dozens of overlay documents. Don't read them all: load what each task needs.

## 1. The tasks

```sh
openspec instructions apply --change <name> --json
```

gives the task list and progress. Read the proposal, `architecture.md` and `tasks.md`; read `design.md`
where a task depends on a decision in it.

## 2. Each task's context

For each pending task, take the IDs and requirements it cites (`§id`, `§spec:…`) and run

```sh
openspec-arch context <cited IDs> --change <name>
```

(or `openspec-arch context --bead <id> --change <name>` when the work is tracked in a bead). This is the governing text the
task must respect: as the change proposes it, with the principles, ancestors and dependencies.

- If anything is listed under `Omitted (mandatory)` (exit code 3), fetch it with the command shown before
  working.
- Text labelled `proposed` is this change's overlay, not yet accepted.
- If the task cites nothing, look for the IDs it touches with `openspec-arch search` and say so.

## 3. Implement and verify

Do the task, cite the IDs you implement in code where it helps (`§id` in a comment or docstring), and tick
it in `tasks.md`. Run `openspec-arch validate` before committing. An unresolved citation is an error: cite a
declared ID. Unaccepted text in `openspec/architecture/` is an error too: move that edit into an overlay in
the change (the `openspec-arch-design` skill), record it as editorial if it only rewords accepted text, or
leave it for the maintainer to accept (as with text extracted by a migration, awaiting `accept --import`).

Tasks can be applied while the change's overlays are still proposals; the maintainer accepts them before the
change is archived.

When the work is tracked in a bead, before closing it record what you implemented against:

```sh
openspec-arch review --bead <id> --change <name>     # shows the cited text, with a token
```

Check that the work matches the text shown, then run the command it prints (with `--expect <token>`). That
becomes the bead's baseline, so later changes to that text show up as impact; without it, the text from
before the bead was created stays the baseline. It is refused while the bead cites something that doesn't
resolve.

## 4. Archiving

Before archiving an `arch` change, by any route (including OpenSpec's own archive workflow), run

```sh
openspec-arch archive-check <name>
```

OpenSpec doesn't run it for you. It fails while overlays remain in the change, while a citation would break once the change's specs are
synchronized, or while a blocking obligation is open. Resolve what it reports; for overlays, the
maintainer accepts them (`openspec-arch accept`, never you) or they are withdrawn. Then archive the change
as usual.

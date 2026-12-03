---
name: openspec-arch-apply
description: Implement tasks of an OpenSpec change that uses the arch schema, loading only the architecture and requirements each task needs. Use when applying or implementing an arch change, or when openspec instructions apply names this skill.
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

(or `openspec-arch context --bead <id>` when the work is tracked in a bead). This is the governing text the
task must respect: as the change proposes it, with the principles, ancestors and dependencies.

- If anything is listed under `Omitted (mandatory)` (exit code 3), fetch it with the command shown before
  working.
- Text labelled `proposed` is this change's overlay, not yet accepted.
- If the task cites nothing, look for the IDs it touches with `openspec-arch search` and say so.

## 3. Implement and verify

Do the task, cite the IDs you implement in code where it helps (`§id` in a comment or docstring), and tick
it in `tasks.md`. Run `openspec-arch validate` before committing: unresolved citations and unaccepted text
are errors.

## 4. Before archiving

```sh
openspec-arch archive-check <name>
```

It fails while overlays remain in the change, while a citation would break once the change's specs are
synchronized, or while a blocking obligation is open. Resolve what it reports; for overlays, the
maintainer accepts them (`openspec-arch accept`, never you) or they are withdrawn. Then archive the change
as usual.

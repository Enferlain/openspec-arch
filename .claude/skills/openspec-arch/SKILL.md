---
name: openspec-arch
description: Find and read the project's persistent architecture (openspec/architecture/) before relying on it. Use when starting work in a project that uses openspec-arch, when work touches a component, guarantee or decision the architecture may govern, when you meet a `§id` citation, or when you are about to read architecture documents directly.
allowed-tools: Bash(openspec-arch:*)
license: Apache-2.0
compatibility: Requires the openspec-arch CLI.
metadata:
  author: openspec-arch
  version: "1.0"
---

The project keeps its architecture in `openspec/architecture/` as documents with stable IDs. Text under a
`What holds` heading is **governing**: the guarantees other work relies on. Everything else is explanation.
`§id` cites an ID; `§spec:<capability>/<requirement>` cites an OpenSpec requirement.

## Orient

```sh
openspec-arch prime                    # areas, principles, active change, open obligations
openspec-arch index [<id>]             # an area and its direct children
openspec-arch search <words>           # find IDs; rank never makes text governing
```

## Get context before relying on architecture

```sh
openspec-arch context <id>…            # governing text, principles, ancestors, dependencies
openspec-arch context <id> --change <c>   # as a change proposes it
openspec-arch context --bead <id>      # what a bead cites
```

Rules:
- **Fetch what was omitted.** If the output has an `Omitted (mandatory)` list or exits with code 3, run the
  commands it gives before you work. Don't proceed on incomplete context unless the user says so.
- **Read notices.** Unaccepted text, suspect reviews and other changes' proposals are listed first. Treat
  unaccepted text as not yet agreed.
- **Prefer context over reading files.** A section read on its own misses the guarantees of its ancestors
  and dependencies; `context` gives them.

## When something needs to change

- To change governing text, don't edit `openspec/architecture/`: use the `openspec-arch-design` skill to
  propose an overlay in a change. Only the maintainer accepts it (`openspec-arch accept`, at a terminal).
  **Never run `openspec-arch accept` yourself.** (Pure rewording that keeps the meaning is the exception:
  edit and record it with `openspec-arch editorial`; the design skill says how.)
- When governing text you depend on changed, use the `openspec-arch-maintain` skill: review the
  relationship with `openspec-arch review`, never clear suspicion by editing.
- To apply or archive an `arch` change, use the `openspec-arch-apply` skill: archiving needs
  `openspec-arch archive-check <change>` first.
- To bring existing design text into architecture (migration, `docs/migration.md`), you may run
  `openspec-arch migrate inventory <file>`, draft the extracted documents in `openspec/architecture/` and the
  `legacy` entries in `ids.yaml`, and write proposed rewrites with
  `openspec-arch migrate rewrite-legacy --write-mapping <file>`. Leave the rest to the maintainer: accepting the
  extraction (`openspec-arch accept --import`), confirming rewrites (`apply: true`, then `--mapping`) and
  shrinking Beads memories. Extracted text stays unaccepted until then, which `validate` reports. Before
  extracting, reconcile superseded or contradictory historical decisions with the user: extract what is agreed
  now, not every past decision.

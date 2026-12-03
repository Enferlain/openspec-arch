---
name: openspec-arch-design
description: Propose new or revised architecture as overlays in an OpenSpec change, for the maintainer to accept. Use when a design decision, guarantee or boundary in openspec/architecture/ needs to be added, changed, split, moved or removed, or when the user asks to design or revise architecture.
allowed-tools: Bash(openspec-arch:*) Bash(openspec:*)
license: Apache-2.0
compatibility: Requires the openspec-arch and openspec CLIs.
metadata:
  author: openspec-arch
  version: "1.0"
---

Accepted architecture changes meaning only through acceptance: you propose, the maintainer accepts. (Rewording
that keeps the meaning is the one exception; see the end.)

## 1. Understand what holds now

```sh
openspec-arch context <id>…            # what it guarantees, and what it depends on
openspec-arch impact <id>              # everything that cites it
```

## 2. Work in a change

Use an existing change, or create one with the `arch` schema:

```sh
openspec new change <name> --schema arch
```

## 3. Write the overlay

```sh
openspec-arch overlay <id> --change <name>
```

copies the accepted document into `openspec/changes/<name>/architecture/` and records its base. Work only
on that copy, never on `openspec/architecture/` itself. Then:
- Edit `What holds` only where a guarantee really changes. Explanatory text can change freely.
- Keep IDs stable. A section ID goes in `<!-- id: … -->` on the line after its heading; cite what the text
  relies on with `§id`, or list it under `requires:` when the text doesn't cite it.
- A new document goes directly into the change's `architecture/` directory, with `id:` in its frontmatter.
- Omitting an ID from the overlay removes it. Update what cites it in the same change where you can (overlay
  the citing documents). List every removed ID in `architecture.md`; if anything still cites it, the
  maintainer records the removal or rename in `openspec/architecture/ids.yaml` when accepting. Don't add it
  there yourself: an ID that is still declared can't be listed in `ids.yaml`, so validation would fail.
- To rename an ID without changing what it says, use `openspec-arch mv <old> <new>` instead of an overlay: it
  renames the declaration, every citation and the records at once, and keeps the text accepted.
- List the overlay in the change's `architecture.md`.

```sh
openspec-arch validate                 # structure, references, the overlay's base
openspec-arch context <id> --change <name>   # read it as the change proposes it
```

If validation says the overlay needs a rebase, the accepted document changed meanwhile: merge that change
into the overlay, then `openspec-arch overlay <id> --change <name> --rebase`.

## 4. Hand it over

Tell the user which overlays are ready and why, and ask the maintainer to accept them:

```
openspec-arch accept <id> --change <name> --decision <source>
```

**Never run `accept` yourself**: it needs an interactive terminal, and the decision is the maintainer's.
If a change is abandoned, `openspec-arch withdraw --change <name> <id>` removes its overlay.

## Rewording without changing meaning

The one edit you may make in `openspec/architecture/` directly: rewording accepted governing text without
changing the guarantee (clearer words, a bullet split in two). Make the edit, then record it:

```sh
openspec-arch editorial <id> --reason "<what changed and why the meaning is the same>"
```

Consumers still become suspect and get reviewed; the maintainer sees the entry. It works only for text that
was accepted before; and if the meaning changed at all, it is not editorial: use an overlay.

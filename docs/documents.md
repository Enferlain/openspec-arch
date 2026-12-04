# Architecture documents

Accepted architecture lives in `openspec/architecture/` as Markdown. Symbolic links in the architecture trees are not followed: each one is reported, and its content isn't checked. A change proposes new or revised architecture as overlays under `openspec/changes/<change>/architecture/`, at the same relative path as the document it replaces. Markdown anywhere else is not architecture.

## Document IDs

Every architecture document declares an ID in its YAML frontmatter:

```markdown
---
id: runstate
title: Run state
requires:
  - principles
---

# Run state
```

- `id` is required. A document without one is a validation error.
- `title` is optional.
- `requires` lists governing dependencies that the text doesn't cite (see [references](references.md)).
- `status` is not used. Whether text is accepted or proposed is computed from where it lives and from acceptance records (see [acceptance](acceptance.md)). A `status` field produces a warning.

## IDs

An ID is lowercase, dot-separated parts: `[a-z][a-z0-9-]*(\.[a-z0-9-]+)*`. For example, `runstate`, `runstate.publication`, `iro.owner-seam`.

IDs are declared, never derived:
- they don't depend on the file path, the heading text, how deeply a section is nested, or its line number;
- moving a file or section, or renaming a heading, never changes how its ID resolves.

Each ID is declared once in accepted architecture, and once within a change's overlays. A duplicate is an error that names every declaration.

## Section IDs

A section gets an ID only when something needs to cite it on its own. The ID goes in an HTML comment on the line after the heading:

```markdown
---
id: runstate
---

# Run state

## Publication
<!-- id: runstate.publication -->

Text about publication.

## Restoration
<!-- id: runstate.restoration requires: principles.single-writer, iro.runs -->

Text about restoration.
```

- The comment must be the first thing after the heading. Blank lines may come between them, but no other content.
- A comment that starts like an ID comment but has stray text after `-->` is an error, not silently ignored.
- `requires:` is optional, and lists IDs separated by commas.
- Headings without the comment have no ID and can't be cited on their own.
- The comment is invisible when Markdown is rendered.

A section extends from its heading to the next heading of the same or higher level.

## Parents

A section's parent is the document, or the ID-bearing section, that contains it.

Documents form areas through directories:
- a directory's `index.md` is the parent of the other documents in that directory;
- it is also the parent of the `index.md` of each subdirectory.

```text
openspec/architecture/
  index.md              id: architecture
  runstate/
    index.md            id: runstate        (parent: architecture)
    publication.md      id: runstate.publication (parent: runstate)
```

An `index.md` without a valid ID can't be a parent. Its directory's documents attach to the next `index.md` up, and validation warns about it.

A dotted prefix is only a naming convention. If `runstate.publication` is moved into the document `iro`, its parent becomes `iro` and its citations keep working. Validation then warns that the prefix names `runstate`, and suggests `iro.publication`.

A section can be promoted to its own document by moving its comment ID into the new document's frontmatter. The ID is unchanged, so every citation still resolves.

## What holds

A heading named `What holds`, at any level, marks governing content: the invariants, constraints and boundaries other text relies on. The governing slice runs from that heading to the next heading of the same or higher level. Deeper headings inside it are part of the slice.

```markdown
---
id: runstate
---

# Run state

## What holds

- References are minted only by their owner and are never reused.

## Publication
<!-- id: runstate.publication -->

### What holds

- A single swap installs the next generation.

### Design

How the swap works.
```

- A `What holds` belongs to the innermost ID-bearing section that contains it. If there is none, it belongs to the document. Above, the first one governs `runstate` and the second governs `runstate.publication`.
- Everything outside `What holds` is explanatory. Changes to explanatory text never make the documents that depend on it suspect.
- Governing slices never overlap. These are errors:
  - an ID-bearing section inside a `What holds` (give it its own `What holds` instead);
  - a `What holds` nested inside another `What holds`;
  - an ID comment on a `What holds` heading itself (put the ID on the section that contains it).
- A unit with more than one `What holds` gets a warning; the slices are read together. An empty `What holds` also gets a warning.
- A section's context always includes its ancestors' governing text. That text becomes a tracked dependency only when the section's own `What holds` cites it.

## The ID registry

`openspec/architecture/ids.yaml` records how IDs changed over time:

```yaml
renamed:            # old -> new; chains collapse, cycles are errors
  runstate.swap: runstate.publication
removed:
  runstate.legacy-handles: {reason: "folded into runstate.owners", see: runstate.owners}
legacy:             # historical identifiers, possibly many-to-many, never rewritten automatically
  D19: [runstate, runstate.restoration]
  "D19/Identities across restoration": runstate.restoration
```

- **`renamed`** maps an old ID to its new one. Chains like `a → b → c` resolve to the end. A cycle is an error.
- **`removed`** records an ID that no longer exists, with a reason and optionally its replacement. An ID can't be both renamed and removed.
- An ID that is still declared can't be listed as renamed or removed: citations of it would be ambiguous.
- **`legacy`** maps historical identifiers, such as decision numbers, to the IDs that now hold their content. `impact` lists their citations as legacy references, and `migrate rewrite-legacy` proposes rewrites but applies only those you confirm (see [migration](migration.md)).

`openspec-arch mv <old> <new>` renames an ID and maintains this file, along with every citation and record (see [acceptance](acceptance.md#renaming-an-id)). `validate --fix` rewrites citations of IDs renamed here by hand.

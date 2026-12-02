# References

Architecture, code, tests and beads refer to architecture with citations. A dependency is written once, as a citation where it applies, and everything else is derived from those citations: the reverse index, impact and freshness.

## Citation syntax

A citation is `§` followed immediately by an ID:

```markdown
Ownership follows §iro.owner-seam.
```

The citation ends at the first character an ID can't contain, so the sentence's final `.` is not part of it. The citation above refers to `iro.owner-seam`.

OpenSpec capabilities and requirements are cited with `§spec:`:

```markdown
Restoration must satisfy §spec:run-state/restoration-keeps-identities.
```

- `§spec:<capability>` cites a capability, using its path under `openspec/specs/` (e.g. `§spec:identity/user-auth`).
- `§spec:<capability>/<requirement-slug>` cites one requirement. The slug is the text after `### Requirement:`, lowercased, with every run of other characters turned into `-`. So `### Requirement: Restoration keeps identities` becomes `restoration-keeps-identities`.

These are not citations:
- text inside fenced code blocks or inline code;
- text inside HTML comments;
- a `§` escaped as `\§`;
- a `§` not followed by a valid ID (`§ 12`).

`§spec:` followed by something that isn't a valid reference (`§spec:Bad`) is a broken spec citation, reported as unresolved. It is never read as a citation of an ID named `spec`.

One limitation: Markdown renders `\\§a` (an escaped backslash, then a citation) and `\§a` the same way, so both are read as escaped. A citation therefore can't directly follow a literal backslash; put a space between them.

## What a citation means depends on where it is

| Where | Relationship | Effect |
|---|---|---|
| Inside a `What holds` section | Governing dependency | A change to the target makes this unit suspect; mandatory context once `context` exists |
| `requires:` in frontmatter or a section's ID comment | Governing dependency | The same, for dependencies the text doesn't cite |
| Elsewhere in an architecture document | Supporting reference | Shown by `impact`; listed (not loaded) in context once `context` exists |
| A configured source file | Implementation reference | Shown by `impact` |
| A configured test file | Verification reference | Shown by `impact` |
| An enrolled instruction file (`instructions:`) | Instruction dependency | Governing for the file: a change to the target makes it suspect (see [freshness](freshness.md)); shown by `impact` |
| A bead's description | Work reference | Shown by `impact`; will be the starting point for `context --bead` |
| An ordinary Markdown link | Navigation only | No relationship |

For example:

```markdown
---
id: runstate.restoration
---

# Restoration

## What holds

- Identity guarantees established by §runstate.publication apply.

## Design

Bookkeeping uses §iro.runs; see also [the IRO overview](../iro.md).
```

- `runstate.publication` is a governing dependency: it's cited inside `What holds`.
- `iro.runs` is a supporting reference.
- The link to `../iro.md` creates no relationship.

To mention an ID inside `What holds` without depending on it, use an ordinary Markdown link.

### `requires` hygiene

- **An ID both cited in governing text and listed in `requires`** gets a warning that the `requires` entry is redundant.
- **A `requires` entry the unit's text never cites** gets an advisory note. This can be legitimate, for example a principle the text doesn't repeat.

## Code, tests and beads

Source, test and instruction files are scanned according to `openspec/arch.yaml`:

```yaml
sources:
  - "src/**/*.py"
tests:
  - "tests/**"
```

```python
def restore():
    """Restore run state (§runstate.restoration)."""
```

- **Citations survive file moves.** The next scan finds them at the new location.
- **Precedence:** a file matched by several lists counts once: as an instruction file first, then a test, then a source.
- **A plain path works as a pattern:** `AGENTS.md` matches that file.
- **A pattern starting with `!` excludes** what the other patterns in the same list include, for example `!src/generated/**`.
- **Never scanned as code:** anything under `openspec/` (architecture, specs and changes have their own readers), `.git/`, `node_modules/`, and symbolic links. Matched symbolic links and binary files are listed as skipped in the coverage. A path that passes through a symbolic link anywhere is never read, in the working tree or in Git snapshots alike.
- **String literals count too.** The scanner doesn't distinguish comments from strings, so exclude fixture files whose strings contain `§` from the globs.
- **Coverage is reported:** how many files were scanned, and any that couldn't be read.

Beads are read live through `bd`, never from a Git snapshot. Findings that depend on them say so. If `bd` isn't available, bead references are reported as not checked, not as absent.

## Resolution

| Citation of | Result |
|---|---|
| A declared ID | Resolves |
| An ID renamed in `ids.yaml` | Resolves to the new ID, with a warning; `validate --fix` rewrites it |
| An ID removed in `ids.yaml` | Error that names the recorded replacement |
| An unknown ID | Error |
| A requirement renamed by an archived change | Resolves to the current name, with a warning |
| A requirement only an active change adds (cited from accepted architecture) | Warning: pending until that change is archived |
| A requirement several active changes add differently (cited from accepted architecture) | Warning: ambiguous; it never binds to one of them |
| A requirement the change removes (cited from inside that change) | Error |
| A requirement the change renames (cited from inside that change) | Resolves to the new name, with a warning |

Inside a change, references resolve against the main specs with that change's deltas applied, in OpenSpec's order: renamed, removed, modified, added. Renames form one history: those of archived changes first, then the change's own, so `A → B` archived and `B → C` in the change resolves `§spec:…/a` to `C`.

A change may already be synchronized into the main specs before it's archived. A delta whose effect is already there (an ADDED requirement with the same content, a RENAMED or REMOVED one already done) is accepted silently. An ADDED requirement whose synchronized version differs is a warning, `delta-out-of-sync`. Only impossible operations are errors.

Every citation is resolved in each view it takes part in. Accepted documents a change doesn't replace, and all source and test files, also take part in that change's view. A citation that resolves in accepted architecture but breaks inside a change (because the change removes or renames what it cites) is reported for that change, as `in change '<name>': …`.

## Reverse lookup

```sh
openspec-arch impact runstate.restoration
openspec-arch impact spec:run-state/restoration-keeps-identities --json
```

This lists everything that cites the target, grouped by relationship kind, with locations and coverage. Citations of an old, renamed ID are listed under the current ID.

- **A removed ID** is shown with its recorded replacement, and every citation still using it is listed as unresolved.
- **An ID declared only in a change's overlay** is shown as proposed in that change.
- **Exit code:** 1 when the target doesn't resolve or anything cites it unresolvably; 0 otherwise.

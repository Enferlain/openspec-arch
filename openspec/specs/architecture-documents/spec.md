# architecture-documents Specification

## Purpose

Defines how persistent architecture is written as Markdown documents with stable identities and governing parts, so that its parts can be addressed, moved and split without breaking references.

## Requirements

### Requirement: Architecture location
The tool SHALL treat Markdown files under `openspec/architecture/` as accepted-architecture candidates and Markdown files under `openspec/changes/<change>/architecture/` as that change's proposed overlays. Other Markdown files SHALL NOT be treated as architecture documents.

#### Scenario: Document outside the architecture tree
- **WHEN** a Markdown file with an `id:` frontmatter field exists under `docs/`
- **THEN** the index does not list it as an architecture document

#### Scenario: Overlay in a change
- **WHEN** `openspec/changes/c1/architecture/runstate.md` declares `id: runstate`
- **THEN** the index records it as a proposed overlay of `runstate` belonging to change `c1`

### Requirement: Document identity
Each architecture document SHALL declare its ID in YAML frontmatter as `id:`. A document without an `id` SHALL produce a validation error. A document MAY declare `title:` and `requires:`. A `status:` field SHALL NOT be used for authority; if present, validation SHALL warn that it is ignored.

#### Scenario: Missing document ID
- **WHEN** `openspec/architecture/runstate.md` has no `id` in its frontmatter
- **THEN** validation reports an error naming the file

#### Scenario: Status field present
- **WHEN** a document's frontmatter contains `status: accepted`
- **THEN** validation warns that `status` is ignored and authority is computed

### Requirement: Section identity
A section SHALL have an ID only when it declares one in an HTML comment on the first non-blank line after its heading, of the form `<!-- id: <id> -->`, optionally followed by `requires: <id>, <id>…` inside the same comment. Sections without such a comment SHALL have no ID.

#### Scenario: Section with ID and requires
- **WHEN** a heading `## Publication` is followed by `<!-- id: runstate.publication requires: principles.single-writer -->`
- **THEN** the index lists section `runstate.publication` with governing dependency `principles.single-writer`

#### Scenario: Heading without ID comment
- **WHEN** a heading has no ID comment after it
- **THEN** the section has no ID and cannot be cited on its own

### Requirement: ID syntax
An ID SHALL match `[a-z][a-z0-9-]*(\.[a-z0-9-]+)*`. A declared ID that does not match SHALL produce a validation error.

#### Scenario: Invalid ID
- **WHEN** a document declares `id: RunState`
- **THEN** validation reports an invalid ID error

### Requirement: IDs are independent of location
Resolving an ID SHALL depend only on its declaration, never on file path, heading text, nesting depth or line number. Moving a file or section, renaming a heading, or promoting a section to its own document with the same ID SHALL NOT change how citations of that ID resolve.

#### Scenario: Section promoted to a document
- **WHEN** section `runstate.publication` is moved into a new file `runstate/publication.md` whose frontmatter declares `id: runstate.publication`
- **THEN** every existing `§runstate.publication` citation resolves to the new document

#### Scenario: Heading renamed
- **WHEN** the heading of section `runstate.restoration` changes from "Restoration" to "Identities across restoration"
- **THEN** citations of `runstate.restoration` still resolve and no validation error is reported

### Requirement: Duplicate IDs
Within accepted architecture, and within one change's overlays, each ID SHALL be declared at most once. A duplicate SHALL produce a validation error naming every declaring location.

#### Scenario: Two documents declare one ID
- **WHEN** two files under `openspec/architecture/` both declare `id: runstate`
- **THEN** validation reports a duplicate-ID error listing both files

### Requirement: Parentage follows containment
A section's parent SHALL be the document or ID-bearing section that contains it. A dotted ID prefix SHALL be a naming convention only. When an ID's prefix names an ID other than its actual parent, validation SHALL warn and suggest a rename.

#### Scenario: Prefix disagrees with location
- **WHEN** section `runstate.publication` is moved into the document `iro`
- **THEN** its parent is `iro`, its citations still resolve, and validation warns that its prefix names `runstate`

### Requirement: Governing parts
A `What holds` heading at any level SHALL mark governing content, extending from that heading to the next heading of the same or higher level. A document-level `What holds` governs the document; one inside an ID-bearing section governs that section. Text outside `What holds` SHALL be explanatory. An ID-bearing section inside a `What holds`, or a `What holds` inside another, SHALL be a validation error, so governing slices never overlap.

#### Scenario: Section governing slice
- **WHEN** section `runstate.publication` contains `### What holds` followed by `### Design`
- **THEN** its governing slice is the content under `### What holds` up to `### Design`

#### Scenario: Identified section inside What holds
- **WHEN** a `## What holds` contains a `### Nested` heading with an ID comment
- **THEN** validation reports an error naming both IDs

### Requirement: Parent governing text and inheritance
A section's context SHALL include its ancestors' governing text. Ancestor governing text SHALL become a tracked dependency of the section only when the section's own `What holds` cites it.

#### Scenario: Uncited parent guarantee changes
- **WHEN** the document-level `What holds` of `runstate` changes and section `runstate.restoration` does not cite it
- **THEN** context for `runstate.restoration` shows the new parent text and `runstate.restoration` is not marked suspect

#### Scenario: Cited parent guarantee changes
- **WHEN** `runstate.restoration`'s `What holds` cites `§runstate.publication` and that slice changes
- **THEN** `runstate.restoration`'s dependency on `runstate.publication` is suspect

### Requirement: ID registry
The tool SHALL read `openspec/architecture/ids.yaml` with optional maps `renamed` (old to new), `removed` (old to reason and optional replacement) and `legacy` (historical identifier to one or more IDs). Rename chains SHALL collapse to their final ID; cycles, and IDs that are declared while also listed as renamed or removed, SHALL be validation errors.

#### Scenario: Rename chain
- **WHEN** `renamed` maps `a` to `b` and `b` to `c`
- **THEN** a citation of `a` resolves to `c`

#### Scenario: Alias cycle
- **WHEN** `renamed` maps `a` to `b` and `b` to `a`
- **THEN** validation reports an alias-cycle error

#### Scenario: Declared ID also renamed
- **WHEN** a document declares `runstate.swap` and `renamed` maps `runstate.swap` to `runstate.publication`
- **THEN** validation reports an error naming `runstate.swap`

### Requirement: Renaming an ID
`openspec-arch mv <old> <new>` SHALL change the declaration, add a `renamed` entry, rewrite citations in Markdown, code and tests, and move the ID's review and acceptance records. It SHALL rewrite Beads descriptions only with `--beads`. It SHALL refuse if `<new>` is already declared.

#### Scenario: Rename with citations in code
- **WHEN** `openspec-arch mv runstate.swap runstate.publication` runs and a Python docstring cites `§runstate.swap`
- **THEN** the declaration, the docstring citation and the record file names use `runstate.publication`, and `ids.yaml` maps `runstate.swap` to `runstate.publication`

#### Scenario: Target already exists
- **WHEN** `openspec-arch mv a b` runs and `b` is already declared
- **THEN** the command exits non-zero and changes nothing

# architecture-references Specification

## Purpose

Defines how architecture IDs and OpenSpec requirements are cited from documents, code, tests and beads, and what kind of relationship each citation creates, so that dependencies are authored once and derived everywhere else.

## Requirements

### Requirement: Citation syntax
A citation SHALL be `§` (U+00A7) followed immediately by an ID. The citation SHALL end at the first character not allowed by the ID syntax, and a trailing `.` SHALL NOT be part of the ID.

#### Scenario: Citation ending a sentence
- **WHEN** text reads `Ownership follows §iro.owner-seam.`
- **THEN** the citation resolves the ID `iro.owner-seam`

### Requirement: Ignored citations in Markdown
In Markdown, citations inside fenced code blocks, inline code spans, and escaped as `\§` SHALL be ignored.

#### Scenario: Example in a code fence
- **WHEN** a fenced code block contains `§runstate`
- **THEN** no relationship to `runstate` is recorded

#### Scenario: Escaped citation
- **WHEN** prose contains `\§runstate`
- **THEN** no relationship to `runstate` is recorded

### Requirement: Relationship kind follows location
In architecture documents, a citation inside a `What holds` section SHALL be a governing dependency, and a citation elsewhere SHALL be a supporting reference. IDs in frontmatter `requires:` or a section's ID-comment `requires:` SHALL be governing dependencies of that document or section. Ordinary Markdown links SHALL NOT create governing dependencies.

#### Scenario: Citation in explanatory prose
- **WHEN** the `### Design` part of `runstate.restoration` cites `§iro.runs`
- **THEN** `iro.runs` is a supporting reference of `runstate.restoration`, not a governing dependency

#### Scenario: Markdown link inside What holds
- **WHEN** a `What holds` section links to `../iro.md` with an ordinary Markdown link
- **THEN** no governing dependency is created

### Requirement: Redundant and uncited declarations
Validation SHALL warn when an ID is both cited inside the governing text and listed in the same unit's `requires` (redundant), and SHALL report as advisory a `requires` entry that the unit's text never cites.

#### Scenario: Redundant requires
- **WHEN** `runstate.restoration` cites `§runstate.publication` in its `What holds` and also lists it in `requires`
- **THEN** validation warns that the `requires` entry is redundant

### Requirement: Spec references
`§spec:<capability>` SHALL cite an OpenSpec capability and `§spec:<capability>/<requirement-slug>` SHALL cite one requirement. The slug SHALL be the requirement name after `### Requirement:`, lowercased, with each run of characters outside `[a-z0-9]` replaced by `-` and leading or trailing `-` removed.

#### Scenario: Requirement slug
- **WHEN** capability `adapter-module-targeting` has `### Requirement: Optimization-owned adapter module targeting`
- **THEN** `§spec:adapter-module-targeting/optimization-owned-adapter-module-targeting` resolves to it

#### Scenario: Slug collision
- **WHEN** two requirements in one capability produce the same slug
- **THEN** validation reports an error naming both requirements

### Requirement: Spec renames are derived
When a spec reference does not resolve, the tool SHALL follow `## RENAMED Requirements` `FROM:`/`TO:` pairs in archived changes to find the current requirement, and SHALL report the reference as renamed rather than broken.

#### Scenario: Requirement renamed in an archived change
- **WHEN** an archived change renamed requirement "Legacy export" to "Portable export" in capability `export`
- **THEN** `§spec:export/legacy-export` resolves to `Portable export` with a renamed-reference warning

### Requirement: Spec references inside a change
In a change's context, spec references SHALL resolve against the main specs with that change's deltas applied: ADDED and MODIFIED requirements resolve labelled proposed, a RENAMED requirement's old slug resolves to its new name with a warning, and a requirement the change REMOVES SHALL be reported as an error where cited.

#### Scenario: Reference to a requirement added by the change
- **WHEN** a change adds requirement "Portable export" and its overlay cites `§spec:export/portable-export`
- **THEN** in that change's context the reference resolves, labelled proposed

#### Scenario: Reference to a requirement the change removes
- **WHEN** a change removes requirement "Legacy export" and its overlay cites `§spec:export/legacy-export`
- **THEN** in that change's context the citation is reported as an error

### Requirement: Pending spec references in accepted architecture
In accepted architecture, a spec reference that resolves only through an active change's deltas SHALL be reported as a warning naming that change, not as an error. A spec reference that no main spec or active change provides SHALL be an error.

#### Scenario: Architecture accepted before spec sync
- **WHEN** an overlay citing `§spec:export/portable-export`, added by change `c1`, is accepted before `c1` is archived
- **THEN** validation warns that the reference is pending in `c1`

### Requirement: Renamed and removed ID citations
A citation of a renamed ID SHALL resolve to its current ID with a warning, and `validate --fix` SHALL rewrite it. A citation of a removed ID SHALL be a validation error naming the recorded replacement when one exists. A citation of an unknown ID SHALL be a validation error.

#### Scenario: Fixing a renamed citation
- **WHEN** a document cites `§runstate.swap` and `ids.yaml` renames it to `runstate.publication`
- **THEN** validation warns, and `validate --fix` rewrites the citation to `§runstate.publication`

#### Scenario: Removed ID cited
- **WHEN** a document cites an ID listed under `removed` with replacement `runstate.owners`
- **THEN** validation reports an error that names `runstate.owners`

### Requirement: Code and test citations
The tool SHALL scan configured source and test paths for citations and record each as an implementation reference, or a verification reference for test paths. Scan results SHALL report how many files were scanned and any that could not be read.

#### Scenario: Docstring citation
- **WHEN** a source file's docstring contains `(§runstate.restoration)`
- **THEN** reverse lookup of `runstate.restoration` lists that file and line as an implementation reference

#### Scenario: File moved
- **WHEN** that source file is moved to another directory
- **THEN** the next scan lists the new location and no reference is reported broken

### Requirement: Bead citations
The tool SHALL read citations from bead descriptions through the `bd` CLI and record each as a work reference.

#### Scenario: Bead cites a section
- **WHEN** a bead's description contains `§runstate.publication`
- **THEN** reverse lookup of `runstate.publication` lists that bead as a work reference

### Requirement: Reverse lookup
For any ID or spec reference, the tool SHALL list everything that cites it, grouped by relationship kind, with source locations.

#### Scenario: Consumers of a section
- **WHEN** `openspec-arch impact runstate.publication` runs
- **THEN** output lists governing consumers, supporting references, code, tests and beads citing it, each with its location

# architecture-migration Specification

## Purpose

Supports bringing existing design text into persistent architecture with whatever provenance exists, without treating imported prose as accepted or losing historical references.

## Requirements

### Requirement: Inventory
`openspec-arch migrate inventory <path>…` SHALL report, for existing Markdown sources, their headings, sizes, historical identifiers (such as `D19`) and every place those identifiers are cited in Markdown, code, tests and beads. It SHALL be read-only.

#### Scenario: Inventory of a large design
- **WHEN** inventory runs on a design file that cites `D19` and code docstrings cite `(D19, Identities across restoration)`
- **THEN** the report lists `D19` with its heading, size and each citing location

### Requirement: Imported content is unaccepted until accepted
Content created in `openspec/architecture/` by migration SHALL have no acceptance record and SHALL be reported unaccepted until accepted.

#### Scenario: After extraction
- **WHEN** a section is extracted from a legacy design into `openspec/architecture/runstate.md`
- **THEN** `runstate` is reported unaccepted

### Requirement: Baseline acceptance with provenance
`openspec-arch accept --import <id>… --from <source>` SHALL follow the interactive acceptance rules and SHALL record `method: imported-baseline` with provenance naming the source file, line range and commit, plus any decision references supplied. Missing decision evidence SHALL NOT prevent a baseline acceptance.

#### Scenario: Baseline for an area
- **WHEN** the maintainer runs `accept --import runstate --from design.md:5120-5188` at commit `c6367d9` in a terminal and confirms
- **THEN** the acceptance record for `runstate` holds `method: imported-baseline` and that provenance

### Requirement: Legacy crosswalk
Migration SHALL record historical identifiers in `ids.yaml` under `legacy`, allowing one identifier to map to several IDs and the reverse. Legacy citations SHALL resolve to candidate IDs and SHALL never be rewritten automatically.

#### Scenario: Legacy citation with two candidates
- **WHEN** code cites `(D19)` and `legacy` maps `D19` to `runstate` and `runstate.restoration`
- **THEN** reverse lookup lists the citation under both candidates as a legacy reference and no file is changed

### Requirement: Confirmed legacy rewrites
`openspec-arch migrate rewrite-legacy` SHALL propose a replacement for each legacy citation and SHALL apply only the replacements confirmed individually, in an interactive terminal or from a reviewed mapping file.

#### Scenario: Partial confirmation
- **WHEN** the user confirms two of three proposed rewrites
- **THEN** exactly those two citations change

### Requirement: Memory migration candidates
Migration inventory SHALL list Beads memories (read through `bd memories`) that cite or restate architecture, so that governing rules can move into architecture and the memory can shrink to its incident and a citation. The tool SHALL NOT edit memories itself.

#### Scenario: Memory restating a rule
- **WHEN** a Beads memory cites a legacy identifier that maps to `principles`
- **THEN** inventory lists the memory as a migration candidate for `principles`

### Requirement: No dropped obligations
Migration inventory SHALL report historical identifiers and headings from the sources that have no mapping in the architecture, so that no governing content is silently dropped.

#### Scenario: Unmapped heading
- **WHEN** a legacy decision heading has no `legacy` entry and no extracted counterpart
- **THEN** inventory lists it as unmapped

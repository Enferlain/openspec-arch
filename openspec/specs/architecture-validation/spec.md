# architecture-validation Specification

## Purpose

Checks architecture, references and records deterministically, reports findings in a stable machine-readable form, and enforces the checks at commit and in CI without claiming more than it verified.

## Requirements

### Requirement: Validate command
`openspec-arch validate` SHALL check identities, references, governing structure, acceptance, overlays and configured freshness, and SHALL exit non-zero when any error is found. It SHALL be read-only except with `--fix`, which SHALL only rewrite citations of renamed IDs.

#### Scenario: Clean project
- **WHEN** `validate` runs on a project with no errors
- **THEN** it exits 0 and writes nothing

#### Scenario: Fix renamed citations
- **WHEN** `validate --fix` runs and two files cite a renamed ID
- **THEN** both citations are rewritten and no other file content changes

### Requirement: Errors
Validation SHALL report as errors: missing, invalid or duplicate IDs; alias cycles; unresolved or removed-ID governing references; malformed frontmatter, ID comments or registry; unaccepted governing text in `openspec/architecture/`; and review obligations configured as blocking.

#### Scenario: Unresolved governing reference
- **WHEN** a `What holds` section cites `§does-not-exist`
- **THEN** validation reports an error with the file, line and ID

### Requirement: Warnings and advisories
Validation SHALL report as warnings or advisories, never errors: citations of renamed IDs, prefix and location mismatches, redundant or uncited `requires`, suspect relationships not configured as blocking, unreviewed relationships, oversized governing slices, high fan-out and incomplete scan or provider coverage.

#### Scenario: Oversized slice
- **WHEN** a governing slice exceeds the configured size limit
- **THEN** validation reports a warning and exits 0 if there are no errors

### Requirement: Finding format
With `--json`, each finding SHALL include a format version, a stable finding identity, type, severity, affected IDs, source locations, revision, dependency path where relevant, coverage and a recommended action. The finding identity SHALL be derived from the finding type and the IDs and relationship involved, not from the run.

#### Scenario: Same finding on two runs
- **WHEN** `validate --json` runs twice and the same relationship is suspect both times
- **THEN** the finding has the same identity in both outputs

### Requirement: Failure to check is distinct
When a check cannot run (an unreadable file, an unavailable `bd`, a stale provider index), validation SHALL report that coverage gap explicitly and SHALL NOT report the check as passed.

#### Scenario: Unreadable architecture file
- **WHEN** an architecture file exists but cannot be read
- **THEN** validation reports it as unchecked and does not treat its IDs as absent or valid

#### Scenario: Spec file unreadable
- **WHEN** a spec file exists but cannot be read and architecture cites it
- **THEN** validation reports the file as unchecked, rather than reporting the references valid

#### Scenario: Beads unavailable
- **WHEN** `bd` is not installed
- **THEN** the report states that bead citations were not checked

### Requirement: Scoped validation
Validation SHALL support `--area <id>` and changed-scope checks against a Git revision, and in both modes SHALL still check global ID uniqueness and resolution of every reference into or out of the checked scope.

#### Scenario: Changed-scope check
- **WHEN** validation runs on the changes since `main` and one changed file introduces an ID already declared elsewhere
- **THEN** the duplicate-ID error is reported

### Requirement: Snapshot-consistent resolution
When validating the working tree, the Git index or a revision, all architecture, OpenSpec specs, change deltas and archived rename deltas SHALL be read from that same snapshot. Beads and code-evidence providers SHALL be reported as live external state in any finding that depends on them.

#### Scenario: Staged spec differs from working tree
- **WHEN** the staged version of a spec lacks a requirement that the working-tree version has, and staged architecture cites it
- **THEN** validation of the staged snapshot reports the reference as unresolved

#### Scenario: Finding depends on a bead
- **WHEN** a `--ci` finding concerns a bead's citation
- **THEN** the finding states that bead data was read live, not from the revision

### Requirement: Commit gate
The tool SHALL provide a Git pre-commit hook that validates the staged snapshot, not the working tree, and SHALL install it by chaining with any existing hook, including Beads' hooks, without replacing them.

#### Scenario: Unstaged fix
- **WHEN** the staged version of a file has an unresolved reference and the working-tree version is fixed but unstaged
- **THEN** the pre-commit hook fails

#### Scenario: Existing Beads hook
- **WHEN** the hook is installed in a repository whose pre-commit hook runs Beads
- **THEN** after installation both the Beads hook and validation run on commit

### Requirement: CI check
`openspec-arch validate --ci` SHALL validate the committed snapshot of a given revision and SHALL produce the same findings regardless of untracked or unstaged files.

#### Scenario: Untracked files present
- **WHEN** CI runs in a checkout containing an untracked Markdown file with a duplicate ID
- **THEN** no finding is reported for that file

### Requirement: No implied completeness
A report with zero findings SHALL state its coverage, including how many architecture files, citations and enrolled consumers were checked, so that an empty report over nothing enrolled is not read as full verification.

#### Scenario: Nothing enrolled
- **WHEN** validation runs in a project with no architecture documents
- **THEN** the report states that zero documents were checked

# openspec-integration Specification

## Purpose

Connects openspec-arch to OpenSpec's change lifecycle through an opt-in schema and supplemental workflows, without forking OpenSpec, altering its spec syntax, or changing stock changes.

## Requirements

### Requirement: Stock changes are unaffected
Changes that do not use the `arch` schema SHALL behave exactly as under stock OpenSpec, and installing openspec-arch SHALL NOT modify `openspec/config.yaml`, OpenSpec-generated skill folders or OpenSpec's spec syntax.

#### Scenario: Stock change after installation
- **WHEN** a `spec-driven` change is created, applied and archived in a project with openspec-arch installed
- **THEN** OpenSpec's status, instructions and archive results are the same as without openspec-arch

#### Scenario: OpenSpec update
- **WHEN** `openspec update` runs after openspec-arch is installed
- **THEN** no openspec-arch file is overwritten and no openspec-arch behavior is lost

### Requirement: Opt-in arch schema
openspec-arch SHALL provide an `arch` schema in `openspec/schemas/arch/`, derived from `spec-driven`, whose artifacts include proposal, specs, overlays under `architecture/`, design and tasks. Detailed overlay and design files SHALL NOT be registered so that stock apply instructs agents to read all of them.

#### Scenario: Apply instructions for an arch change
- **WHEN** `openspec instructions apply --change c1 --json` runs for an `arch` change with 40 overlay files
- **THEN** the context file list does not enumerate the 40 overlay files

### Requirement: Architecture-aware apply
openspec-arch SHALL provide an apply workflow for `arch` changes that obtains bounded context through `openspec-arch context --change <c>` and `--bead`, instead of reading every design, spec and task file.

#### Scenario: Applying one task
- **WHEN** an agent applies a task of an `arch` change using the architecture-aware workflow
- **THEN** it loads context for that task's cited IDs and requirements, and reports any omitted mandatory content before working

### Requirement: Archive check
openspec-arch SHALL provide a pre-archive check for `arch` changes that fails on remaining overlays, references in surviving architecture that will not resolve once the change's spec deltas are synchronized, and blocking obligations, and SHALL integrate it through OpenSpec's lifecycle actions when the installed OpenSpec supports them and through the archive skill instructions otherwise.

#### Scenario: Installed OpenSpec without lifecycle actions
- **WHEN** the installed OpenSpec does not support `change.archive.before`
- **THEN** the archive check runs from the openspec-arch archive instructions and `openspec-arch` reports that lifecycle integration is unavailable

### Requirement: OpenSpec read from its documented files
openspec-arch SHALL read specs, change deltas and archived deltas from the files in OpenSpec's documented format, within the snapshot being processed, and SHALL NOT import OpenSpec internals. It SHALL use the `openspec` CLI only for version detection and lifecycle operations, and SHALL report the detected version in `openspec-arch status`.

#### Scenario: Version reported
- **WHEN** `openspec-arch status` runs with OpenSpec 2.2.0 installed
- **THEN** output includes OpenSpec version 2.2.0 and which integrations are available for it

### Requirement: Spec coverage in context
Context resolution SHALL cover OpenSpec main specs and change deltas at requirement granularity, so that a task's context includes only the requirements it cites or that its cited architecture cites, never every spec in full.

#### Scenario: Large spec set
- **WHEN** a task cites one requirement in a capability with 30 requirements
- **THEN** its context includes that requirement and not the other 29

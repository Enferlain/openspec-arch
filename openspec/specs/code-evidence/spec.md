# code-evidence Specification

## Purpose

Adds optional discovered evidence about code relationships to impact and review, while keeping native validation independent of any provider and never treating inferred relationships as declared ones.

## Requirements

### Requirement: Providers are optional
Every native command SHALL work without any code-evidence provider. A missing, unavailable or failing provider SHALL reduce only the discovered evidence reported, and SHALL be reported as degraded coverage.

#### Scenario: Provider absent
- **WHEN** `impact --diff` runs and no provider is installed
- **THEN** declared impact is reported in full and the output states that discovered code evidence is unavailable

### Requirement: Provider interface
A provider SHALL be able to answer: consumers of a code location, related symbols, changed symbols for a diff, affected tests, and its own coverage and freshness. A provider that cannot answer a question SHALL report that, not an empty result.

#### Scenario: Unsupported question
- **WHEN** a provider does not support affected-test lookup
- **THEN** impact output marks affected tests as not checked

### Requirement: Discovered evidence is labelled
Evidence from a provider SHALL be labelled as candidate relationships, kept separate from declared citations, and SHALL never create governing dependencies, review obligations or acceptance state.

#### Scenario: Provider suggests a consumer
- **WHEN** the provider reports that a document mentions a changed function
- **THEN** impact lists the document as a candidate, and no relationship of it becomes suspect

### Requirement: Stale or partial index
When the provider reports a stale, partial or unknown index state, the tool SHALL report it with the affected scope and SHALL NOT trigger reindexing itself.

#### Scenario: Stale index
- **WHEN** the provider's index is older than the working tree
- **THEN** impact output states the index is stale and does not start indexing

### Requirement: Codebase Memory provider
openspec-arch SHALL include a provider that uses the Codebase Memory command-line interface, detected at runtime, and SHALL report the detected version and whether its index covers the project.

#### Scenario: Codebase Memory installed
- **WHEN** the `codebase-memory` CLI is available with an index for the project
- **THEN** `impact --diff` includes changed symbols, their callers and documents mentioning them as candidates, with the provider version

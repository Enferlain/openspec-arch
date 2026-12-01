# Spec Delta

## Purpose

Connects agent harness events to the openspec-arch CLI so that context arrives at the point of work, with Claude Code supported first and every other harness able to rely on the CLI and skills alone.

## ADDED Requirements

### Requirement: Adapters only call the CLI
Every harness adapter SHALL implement each behavior as a call to the openspec-arch CLI, passing event data as arguments, and SHALL contain no parsing of architecture or policy of its own. Every behavior an adapter provides SHALL also be available by running the CLI directly.

#### Scenario: Harness without hooks
- **WHEN** an agent in a harness without an adapter runs `openspec-arch prime` and `openspec-arch context --bead x-12`
- **THEN** it receives the same output a hook would have injected

### Requirement: Claude Code adapter events
The Claude Code adapter SHALL run `prime` at session start and after compaction, notify the CLI of compaction for deduplication, add file-range context after reads of architecture files, add search context after Grep and after shell commands whose output contains architecture paths, and show governing text for cited IDs when a bead is created or updated.

#### Scenario: Read of an architecture file
- **WHEN** the agent reads lines 40–90 of `openspec/architecture/runstate.md` in Claude Code
- **THEN** the adapter calls `context --file openspec/architecture/runstate.md --lines 40:90` with the session ID and adds its output to the agent's context

#### Scenario: Bead creation
- **WHEN** the agent runs `bd create` with a description citing `§runstate.publication`
- **THEN** the adapter adds the governing text of `runstate.publication` to the agent's context

### Requirement: Accept permission rule
The Claude Code adapter SHALL install a permission rule that makes `openspec-arch accept` require the user's approval, in addition to the terminal requirement, and its documentation SHALL state that whether permission modes bypass the rule is unverified.

#### Scenario: Agent attempts acceptance
- **WHEN** an agent in Claude Code attempts to run `openspec-arch accept runstate`
- **THEN** Claude Code asks the user for permission before running it

### Requirement: Adapter failures do not block work
When the CLI fails or exceeds its time limit during a hook, the adapter SHALL report the failure in the agent's context and SHALL NOT block the tool call it was attached to, except for checks explicitly configured as blocking.

#### Scenario: CLI error during read hook
- **WHEN** the context command exits with an internal error after a read
- **THEN** the read result is delivered with a note that architecture context could not be loaded

### Requirement: Active change for hooks
The adapter SHALL pass the active change to the CLI when it can determine it, and when it cannot, context SHALL resolve against accepted architecture with the notice of other changes' proposals.

#### Scenario: No active change known
- **WHEN** the agent reads an accepted architecture file and no active change is known
- **THEN** the context shows accepted text and names changes that propose revisions to it

### Requirement: Documented adapters for other harnesses
The repository SHALL document, for Codex, Antigravity, OMP, OpenCode and Hermes, the extension mechanism each provides and how each adapter behavior maps onto it, including behaviors that harness cannot support.

#### Scenario: Harness lacking tool hooks
- **WHEN** a reader consults the Antigravity adapter documentation
- **THEN** it states which behaviors fall back to skills and the CLI because no tool hooks are available

# architecture-context Specification

## Purpose

Gives agents the governing text their work depends on, bounded by a budget, with explicit reporting of anything mandatory that was left out, both on request and when agents read or search architecture directly.

## Requirements

### Requirement: Index
`openspec-arch index [area]` SHALL list IDs with title, path, size estimate, authority and review status. Given an area, it SHALL list that ID and its direct children only, not every descendant.

#### Scenario: Area index
- **WHEN** `openspec-arch index runstate` runs and `runstate` has sections that themselves have sections
- **THEN** output lists `runstate` and its direct children, without their descendants' content

### Requirement: Search
`openspec-arch search <query>` SHALL return matching IDs with their location and authority. Search rank SHALL NOT change any item's authority or mark it governing.

#### Scenario: Search hit in explanatory text
- **WHEN** a query matches only the `### Design` part of `runstate.publication`
- **THEN** the result lists `runstate.publication` with its authority and the matched location

### Requirement: Context resolution
`openspec-arch context` SHALL resolve, for IDs, a change, a bead, a spec capability or a file range, the governing text of the target, applicable principles, ancestors' governing text, the governing slices of its governing-dependency closure, relevant spec requirements and pending obligations, each with path, ID, authority and revision.

#### Scenario: Context for a bead
- **WHEN** `openspec-arch context --bead x-12` runs and the bead cites `§runstate.restoration` and `§spec:run-state/restoration`
- **THEN** output includes the governing text of `runstate.restoration`, its ancestors' governing text, its governing dependencies' slices and the cited requirement

#### Scenario: Dependency cycle
- **WHEN** the governing-dependency closure contains a cycle
- **THEN** each ID appears once and the cycle is reported

### Requirement: Disclosure levels
Context SHALL offer `--index` (navigation only), `--contract` (governing text and dependencies, the default) and `--full` (adds the target's complete text). Supporting references SHALL be listed by ID and size, not included, at every level.

#### Scenario: Full level
- **WHEN** `openspec-arch context runstate.publication --full` runs
- **THEN** output includes the complete text of `runstate.publication` in addition to the contract content, and supporting references only as IDs and sizes

### Requirement: Budgets
Each context-producing command SHALL have a budget in estimated tokens (characters divided by 4), configurable in `openspec/arch.yaml`, with defaults of 24000 for `context`, 2000 per read or search hook call and 3000 for `prime`.

#### Scenario: Configured budget
- **WHEN** `arch.yaml` sets the context budget to 8000
- **THEN** `context` output without overrides stays within 8000 estimated tokens unless a single requested slice exceeds it

### Requirement: Notices first
Notices about unaccepted text, conflicts, open reviews, triage obligations and other changes' proposals affecting the shown IDs SHALL appear before content, within a reserved share of the budget. When they exceed it, they SHALL be summarized as counts by type with the command that lists them, never dropped.

#### Scenario: Many notices
- **WHEN** 60 suspect relationships apply to the requested context
- **THEN** output begins with a count of suspect relationships and the command to list them, followed by content

### Requirement: Mandatory content is never silently omitted
Mandatory content SHALL never be cut within a slice. When it does not fit, output SHALL end at a slice boundary with an `Omitted (mandatory)` list giving each missing ID, its size, why it is required and the exact command to fetch it, and the command SHALL exit with code 3 and report `"complete": false` in JSON output.

#### Scenario: Closure exceeds budget
- **WHEN** the governing-dependency closure of a target exceeds the budget
- **THEN** output lists the omitted IDs with sizes and a fetch command, and the exit code is 3

#### Scenario: Acknowledged incomplete context
- **WHEN** the same command runs with `--allow-incomplete`
- **THEN** the omitted list is still printed and the exit code is 0

### Requirement: Retrieval always progresses
When IDs are requested explicitly, the first requested mandatory slice SHALL always be returned whole, marked over-budget if it exceeds the budget, so that repeating a suggested fetch command always returns at least one more slice.

#### Scenario: Single oversized slice
- **WHEN** `openspec-arch context --ids big.section` runs and its governing slice alone exceeds the budget
- **THEN** the whole slice is returned, marked over-budget

### Requirement: Deterministic output
Given the same repository state, inputs and budget, context output SHALL be identical. Order SHALL follow the fill order (target, principles, ancestors, dependencies closest first, full text, supporting references) with ties broken by ID.

#### Scenario: Repeated call
- **WHEN** `context` runs twice on an unchanged repository with the same arguments
- **THEN** both outputs are byte-identical

### Requirement: Change-scoped context
`context --change <c>` and any context call with `--change <c>` SHALL resolve with that change's overlays applied and labelled proposed, and SHALL include the change's task obligations and spec deltas relevant to the resolved IDs.

#### Scenario: Overlay shown in change context
- **WHEN** change `c1` overlays `runstate.publication` and `context runstate.publication --change c1` runs
- **THEN** the overlay text is shown, labelled proposed, along with the accepted text it replaces summarized as its ID and fingerprint

### Requirement: File-range context
`openspec-arch context --file <path> --lines <from>:<to>` SHALL resolve the IDs whose sections overlap that range and return their governing and ancestor governing text, open obligations and pending overlays, within the hook budget. For a file inside a change's overlay directory, that change SHALL be the active change.

#### Scenario: Agent read the middle of a section
- **WHEN** the range covers only explanatory text inside `runstate.restoration`
- **THEN** output includes `runstate.restoration`'s governing text and the governing text of its ancestors

### Requirement: Per-session deduplication
When given a session identifier, file-range and search context SHALL omit governing text already shown in that session at the same fingerprint, SHALL show it again if its fingerprint changed, and SHALL forget the session's history when told the session was compacted. Session history SHALL be stored outside Git-tracked files.

#### Scenario: Repeated read
- **WHEN** an agent reads the same section twice in one session
- **THEN** the second read's context omits the governing text already shown and says it was shown earlier

#### Scenario: After compaction
- **WHEN** the session is reported compacted and the agent reads the section again
- **THEN** the governing text is shown again

### Requirement: Search output context
Given the output of a shell search, the tool SHALL take file paths and line numbers from `path:line:` prefixes, resolve the architecture IDs hit, and return their IDs and the governing text of the first matches within the hook budget, with a count of the rest.

#### Scenario: Grep over architecture
- **WHEN** `grep -rn swap openspec/architecture` output has hits in five sections
- **THEN** context lists all five IDs and includes governing text for as many as fit, with a count of those not included

### Requirement: Prime
`openspec-arch prime` SHALL print, within its budget, navigation to the top-level areas, the governing text of principles, the active change if known, high-priority unresolved obligations, unseen editorial entries, and the commands to retrieve more. It SHALL NOT print all architecture.

#### Scenario: Session start
- **WHEN** `prime` runs in a project with 30 architecture documents
- **THEN** output lists top-level areas and principles' governing text, not the text of all 30 documents

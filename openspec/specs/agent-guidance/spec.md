# agent-guidance Specification

## Purpose

Gives every agent harness the same instructions for working with persistent architecture through shared skills and a managed instruction block, and keeps derived instruction content synchronized with the architecture it restates.

## Requirements

### Requirement: Shipped skills
openspec-arch SHALL install its skills into `.agents/skills/` under names beginning `openspec-arch`, covering navigation and entry, architecture design and revision, maintenance and review, and architecture-aware apply. It SHALL NOT install modified copies of OpenSpec's own skills.

#### Scenario: Installation
- **WHEN** `openspec-arch init` runs in a project
- **THEN** `.agents/skills/` contains the openspec-arch skills and OpenSpec's skill folders are unchanged

### Requirement: Managed instruction block
`openspec-arch init` SHALL add a delimited managed block to `AGENTS.md` and `CLAUDE.md` that points agents to `openspec-arch prime` and the skills. Re-running SHALL update only the block's content and SHALL leave all text outside it, including other tools' managed blocks, unchanged.

#### Scenario: Existing Beads block
- **WHEN** `init` runs on a `CLAUDE.md` that already contains a Beads managed block and user text
- **THEN** the openspec-arch block is added and the Beads block and user text are byte-identical to before

### Requirement: Derived instruction blocks
Enrolled instruction files can contain generated blocks that extract named governing slices. `openspec-arch generate` SHALL rebuild them from current architecture, and validation SHALL report a generated block whose content differs from what it would generate.

#### Scenario: Principle changed
- **WHEN** a principle extracted into a generated block in `CLAUDE.md` changes
- **THEN** validation reports the block as out of date and `generate` rewrites only that block

### Requirement: Instructions state the rules agents must follow
The skills and managed block SHALL instruct agents to obtain context before relying on architecture, to fetch omitted mandatory content before working, to propose architecture changes as overlays, never to run `accept`, and to use `review` rather than editing to clear suspicion.

#### Scenario: Agent wants to change governing text
- **WHEN** an agent following the skills needs a governing guarantee changed
- **THEN** the skill directs it to write an overlay in a change and ask the maintainer to accept it

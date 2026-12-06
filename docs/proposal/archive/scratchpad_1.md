# **OpenSpec Modular — consolidated design**

`openspec-modular`**&#x20;is an extension of OpenSpec for large, evolving architectural changes.** It adds modular design management, dependency-aware context retrieval, lifecycle hooks and architectural validation while preserving OpenSpec's existing workflow and Beads integration.

One repository, one package, one CLI. No OpenSpec fork, alternative specification system or additional task tracker.

## **1. What we are extending**

OpenSpec already handles much of what we need. The extension should build on those capabilities rather than duplicate them.

| Capability                           | Responsibility |
| ------------------------------------ | -------------- |
| Change lifecycle                     | OpenSpec       |
| Artifact schemas and templates       | OpenSpec       |
| Behavioral specifications and deltas | OpenSpec       |
| Specification archival               | OpenSpec       |
| Task tracking and dependencies       | Beads          |
| Persistent architecture              | **Extension**  |
| Modular design documents             | **Extension**  |
| Document-level dependencies          | **Extension**  |
| Context retrieval and priming        | **Extension**  |
| Architectural consistency tracking   | **Extension**  |
| Agent lifecycle integration          | **Extension**  |

OpenSpec's custom schemas, project configuration and machine-readable CLI interfaces provide the necessary integration points.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub+1



## **2. Modular artifacts and persistent architecture**

Introduce an opt-in `modular` schema derived from `spec-driven`.

```
openspec/
├── config.yaml
├── schemas/
│   └── modular/
├── architecture/
│   ├── index.md
│   ├── principles.md
│   ├── terminology.md
│   ├── subsystems/
│   └── decisions/
├── specs/
└── changes/
    └── <change>/
        ├── proposal.md
        ├── design.md
        ├── design/
        ├── decisions/
        ├── research/
        ├── specs/
        └── tasks.md
```

### **Artifact responsibilities**

| Artifact        | Responsibility                                 |
| --------------- | ---------------------------------------------- |
| `architecture/` | Accepted, persistent system architecture       |
| `proposal.md`   | Motivation and scope of a change               |
| `design.md`     | Compact change-specific design overview        |
| `design/`       | Detailed design developed within a change      |
| `decisions/`    | Decision rationale and provenance              |
| `research/`     | Investigations, alternatives and evidence      |
| `specs/`        | Behavioral contracts                           |
| `tasks.md`      | Implementation milestones and Beads references |

Two important design choices:

**Detailed designs are not registered as glob-based OpenSpec artifacts.** Otherwise, OpenSpec's standard apply skill instructs agents to load every matching document, defeating selective retrieval.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub



**Architecture persists outside individual changes.** Archiving a completed change must not remove the governing architectural knowledge needed by subsequent changes.

This supports both large standalone changes and architectural initiatives spanning multiple OpenSpec changes.

## **3. Living design model**

Design documents should behave like maintained source code, not chronological discussion logs.

When a decision changes an existing mechanism, update its canonical description. Preserve the previous reasoning in decision records and Git history.

Architectural development lifecycle

**Persistent architecture**

Accepted design

**OpenSpec change**

Explore and propose architectural modifications

**Acceptance and reconciliation**

Update affected architecture and requirements

**Implementation and verification**

OpenSpec + Beads

**Archive change**

Architecture survives; specifications are synchronized

Architectural acceptance and implementation completion must remain separate concepts. An accepted architecture may describe mechanisms that are still being built.

Proposed designs must not silently override accepted designs. When a change is approved, its governing design should be reconciled into the persistent architecture before dependent implementation proceeds.

This prevents chronological precedence rules such as "D21 overrides D16" from becoming necessary.

## **4. Document structure and dependencies**

Each substantial design document receives lightweight metadata.

```
---
id: execution.transitions
title: Governed execution transitions
status: accepted

requires:
  - execution.identity
  - execution.authority

specs:
  - accepted-execution
---
```

Documents can be created, subdivided, merged and moved as the architecture evolves.

The extension distinguishes three kinds of relationships:

| Relationship            | Meaning                                                 |
| ----------------------- | ------------------------------------------------------- |
| `requires`              | Governing knowledge required to interpret this document |
| `specs`                 | Behavioral requirements associated with the design      |
| Ordinary Markdown links | Supporting references and additional information        |

Only `requires` participates in mandatory dependency resolution.

This distinction is important. Automatically following every link would eventually pull the entire architecture back into context.

Stable identifiers allow document reorganizations without requiring every task and reference to be rewritten.

### **Progressive disclosure**

Borrow the useful idea from Living Docs of providing different levels of detail:

- **Index:** document identifiers, titles and descriptions.
- **Contract:** explicitly authored governing sections.
- **Full:** complete document, including rationale and details.

The full document remains canonical. Reduced views are extracted deterministically, not generated and maintained as separate summaries.

## **5. Context engine**

The extension's CLI provides the context-management functionality missing from OpenSpec.

```
openspec-modular prime
openspec-modular index
openspec-modular search "execution authority"
openspec-modular context execution.transitions
openspec-modular context --change <name>
openspec-modular context --bead <id>
openspec-modular impact execution.identity
openspec-modular validate
```

| Command    | Responsibility                                         |
| ---------- | ------------------------------------------------------ |
| `prime`    | Compact session-level governing context                |
| `index`    | Discover available architecture and design documents   |
| `search`   | Find relevant authoritative knowledge                  |
| `context`  | Resolve documents and governing dependencies           |
| `impact`   | Find potentially affected documents and work           |
| `validate` | Check architectural structure and consistency metadata |

### **Context resolution**

**Change / task / bead / document**

**Resolve context**

Global principles

Selected design

Required dependencies

Applicable specs

Pending revisions

Task obligations

**Bounded, authoritative context**

Original source content with provenance

The resolver should:

- Deduplicate dependencies and handle cycles.
- Distinguish accepted design from proposals and historical records.
- Respect the active change and its design modifications.
- Report unresolved references instead of silently ignoring them.
- Report context size and explicitly identify material that could not fit.

No mandatory vector database or LLM-generated retrieval pipeline. Search helps discover relevant documents; declared dependencies establish mandatory context.

## **6. Priming and lifecycle hooks**

Priming is a core feature, not an optional addition.

It follows the same principle as `bd prime`: restore relevant working knowledge automatically rather than relying on an agent remembering to consult it.

```
bd prime
openspec-modular prime
```

The prime output should remain compact regardless of project size. It provides architectural purpose, governing principles, active changes, navigation and outstanding reconciliation notices.

Detailed context is loaded at subsequent points of work.

| Event                 | Behavior                                  |
| --------------------- | ----------------------------------------- |
| Session start         | Prime architectural context               |
| Context compaction    | Restore priming and selected work context |
| Bead selection        | Load applicable design and requirements   |
| Bead creation/update  | Resolve context for planning and scope    |
| Design modification   | Report affected dependencies              |
| Implementation review | Check against applicable architecture     |
| Bead completion       | Validate references and review freshness  |

The core implementation should be harness-independent, with thin adapters for Claude Code, Codex, Gemini, Hermes and other agents.

Hooks should not inject thousands of tokens after every tool call. They operate at meaningful lifecycle boundaries.

### **Native OpenSpec lifecycle integration**

OpenSpec's recently merged lifecycle actions provide additional integration points.

| OpenSpec event             | Extension action                  |
| -------------------------- | --------------------------------- |
| `change.create.before`     | Consult applicable architecture   |
| `change.apply.before`      | Load additional governing context |
| `change.apply.completed`   | Check design consistency          |
| `change.archive.before`    | Reconcile persistent architecture |
| `change.archive.completed` | Validate surviving references     |

These actions are instruction-based, rather than independently enforced executable hooks. Harness hooks remain necessary for session priming and work performed directly through Beads.

[OpenSpec lifecycle implementation](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/lifecycle.ts?utm_source=chatgpt.com)

## **7. Agent skills**

Keep the standard OpenSpec 2.x skills intact.

Use the custom schema, project context and operation guidance wherever possible. Add extension-specific skills for behavior that OpenSpec does not currently provide.

| Skill                     | Responsibility                                           |
| ------------------------- | -------------------------------------------------------- |
| `openspec-modular`        | Extension entry point and workflow integration           |
| `openspec-modular-design` | Develop, decompose and revise architectural designs      |
| `openspec-modular-review` | Reconcile changes, analyze impact and review consistency |

These skills supplement the standard OpenSpec workflows rather than replace them.

We should not maintain copies of upstream propose, apply, verify and archive skills unless a concrete incompatibility makes it necessary.

## **8. Beads integration**

Beads remains the authority for work decomposition, execution dependencies, progress and completion.

Each relevant bead carries references to:

- Its OpenSpec change.
- Governing design identifiers.
- Applicable specification requirements.
- Acceptance and qualification criteria.

The extension resolves these references when work is selected.

For large initiatives, a Beads epic can coordinate multiple OpenSpec changes. We do not need another roadmap format, scheduler or work hierarchy.

Keep `tasks.md` compatible with existing OpenSpec–Beads integrations.

## **9. Design evolution and freshness**

Borrow the suspect-link mechanism from Doorstop.

When a governing document changes, its dependents become candidates for reconsideration.

**execution.identity**

Content changed since dependency review

execution.transitions

Review needed

execution.preparation

Review needed

Related specification

Review needed

Implementation bead

Review needed

A content fingerprint records the dependency revision against which a document or task was reviewed.

A changed fingerprint does **not** mean its consumer is incorrect. It means the previous consistency review may no longer be valid.

The reviewer can confirm that no changes are needed or reconcile the affected record.

This is deterministic impact tracking, not an attempt to automatically prove architectural prose correct.

## **10. Validation**

The extension supplements `openspec validate` with checks OpenSpec does not currently perform.

| Check                               | Behavior                                   |
| ----------------------------------- | ------------------------------------------ |
| Duplicate identifiers               | Error                                      |
| Missing required dependencies       | Error                                      |
| Invalid design references           | Error                                      |
| Invalid specification references    | Error                                      |
| Missing indexed documents           | Error                                      |
| Unreconciled accepted revisions     | Report affected work; block where required |
| Stale dependency reviews            | Review required                            |
| Oversized context units             | Advisory                                   |
| Unreferenced architecture documents | Advisory                                   |

Semantic contradictions still require architectural reasoning. Validation makes structural omissions and stale assumptions visible.

## **11. Repository structure**

```
openspec-modular/
├── schemas/
│   └── modular/
│       ├── schema.yaml
│       └── templates/
├── skills/
├── hooks/
│   ├── claude/
│   ├── codex/
│   ├── gemini/
│   └── hermes/
├── src/
│   ├── cli/
│   ├── documents/
│   ├── authority/
│   ├── dependencies/
│   ├── context/
│   ├── validation/
│   └── integrations/
│       ├── openspec/
│       └── beads/
└── tests/
```

Markdown and Git remain the source of truth. Generated indexes and caches must be reconstructable.

## **12. Implementation order**

These are implementation stages within the same design, not alternative proposals.

1

**Artifact and document model**

Custom schema, templates, persistent architecture, document metadata, authority rules and navigation.

2

**Context engine**

Index, search, dependency resolution, progressive disclosure, prime and structural validation.

3

**Workflow integration**

Extension skills, OpenSpec configuration, Beads references and initial harness hooks.

4

**Design evolution**

Dependency fingerprints, impact analysis, reconciliation and archive validation.

5

**Integration qualification**

Test ordinary changes, large modular changes, architectural revisions, compaction, archival and cross-change dependencies.

## **Final architectural boundary**

## **OpenSpec**

Change lifecycle

Specification management

Artifact workflows

Archival

### **openspec-modular**

Extension of OpenSpec

Living architecture

Modular design

Context resolution

Priming & hooks

Dependency tracking

Validation

## **Beads**

Work decomposition, dependencies, execution and progress

**This is the design I would proceed with.** It preserves the substantive ideas from our discussion while incorporating what we learned from OpenSpec 2.x, Living Docs, SpecD, Doorstop and Beads.

The remaining implementation decisions—language, exact metadata syntax, hook adapters and integration testing—do not require reconsidering the overall architecture.

The principal known limitation is that standard OpenSpec still loads registered specification and task artifacts in full. We deliberately avoid that problem for detailed design documents; selective loading of other artifact types can be addressed if it becomes necessary.

We have enough information to start implementing this.

## Continues in scratchpad_2.md

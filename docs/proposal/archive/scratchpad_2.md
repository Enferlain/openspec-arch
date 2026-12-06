# **OpenSpec Modular — maintainability and living documentation**

This extends the consolidated `openspec-modular` proposal rather than replacing it. OpenSpec and Beads remain the foundation, and the extension retains its modular design, context resolution, priming and validation capabilities.

The missing piece is a **maintenance model that scales with the amount of architectural knowledge**.

Splitting 130k tokens into 30 documents makes the knowledge easier to retrieve, but potentially harder to maintain. Every new document introduces dependencies, opportunities for duplication, and another place where outdated assumptions can survive.

I think the extension needs to address three different kinds of consistency:

| Consistency                       | Question                                                                |
| --------------------------------- | ----------------------------------------------------------------------- |
| Internal design consistency       | Do the architectural documents still agree with each other?             |
| Design–implementation consistency | Does the implementation satisfy the intended architecture?              |
| Design–work consistency           | Are planned and ongoing tasks still appropriate for the current design? |

The third one is especially important when Beads is available. Most documentation systems address the first two, but we have the opportunity to connect architectural evolution directly to the work that needs to happen.

## **1. What we can learn from existing implementations**

I've inspected the repositories you linked. Each approaches living documentation from a different direction, and there are useful mechanisms we can incorporate without adopting another development system.

### **c-docc — dependency-aware review**

[Repository](https://github.com/ljleb/c-docc?utm_source=chatgpt.com) · C/C++ and Clang-based analysis

c-docc is more sophisticated than a simple documentation freshness checker.

It links documentation sections to source code, constructs a dependency graph of code symbols, and identifies documentation requiring review when those symbols **or their dependencies** change.

For example, if documentation describes `read()`, and `read()` calls `parse()`, which calls `tokenize()`, changing `tokenize()` can invalidate the documentation's review of `read()`.

It achieves this through local and recursive fingerprints, including handling cycles using strongly connected components.

A change propagates through tracked dependencies to the documentation that describes them.

It also has an explicit review mechanism:

```
c-docc check
c-docc approve
c-docc invalidate
```

The approval records the documentation section, referenced symbol identities, fingerprints and an optional reason.

**What we should borrow:** dependency-path diagnostics, explicit review records, and the ability to invalidate a specific section rather than an entire document collection.

One thing I would not copy is its behavior of automatically establishing a new baseline for edited documentation sections. Editing a document doesn't necessarily mean all its dependencies have been reconsidered.

Sources: [Symbol graphs](https://github.com/ljleb/c-docc/blob/main/docs/explanation/symbol-graphs.md?utm_source=chatgpt.com), [Review workflow](https://github.com/ljleb/c-docc/blob/main/docs/how-to/review-linked-docs.md?utm_source=chatgpt.com), [Approval format](https://github.com/ljleb/c-docc/blob/main/docs/reference/cli.md?utm_source=chatgpt.com).

### **grund — traceability and structured knowledge**

[Repository](https://github.com/agent-grounds/grund?utm_source=chatgpt.com) · Rust

This is arguably the most relevant project for our **design document model**.

Grund treats documentation, code, tests, requirements and decisions as typed declarations in a repository-wide knowledge graph.

A code comment can cite a particular specification section:

```
def clean_username(username):    # §FS-login.format.1    return username.strip()
```

The declaration can be retrieved independently of its physical file location:

```
grund FS-login.format.1
grund FS-login --toc
grund FS-login --full
grund refs FS-login
grund check
```

Its particularly interesting features include:

| Feature                     | Relevance to OpenSpec Modular                                |
| --------------------------- | ------------------------------------------------------------ |
| Section-level identifiers   | Retrieve precise governing knowledge                         |
| Typed declarations          | Distinguish architecture, requirements and decisions         |
| Reverse references          | Find affected documentation, code and tests                  |
| Section fingerprints        | Detect certain reference changes caused by restructuring     |
| Generated indexes           | Avoid manually maintaining navigation                        |
| Configurable citation rules | Enforce architectural relationships                          |
| Managed agent instructions  | Keep agent guidance synchronized with repository conventions |

Grund also provides an optional co-change recipe that checks whether changed source files have related specification and test edits, or explicitly justified exceptions.

However, that is file-level evidence, not proof that the edits are correct or sufficient. Its ordinary validation also checks structural grounding rather than proving semantic consistency.

**What we should borrow:** stable section references, progressive disclosure, generated indexes, reverse references and configurable structural rules.

Sources: [Declaration maintenance](https://github.com/agent-grounds/grund/blob/main/docs/user-facing/structure.md?utm_source=chatgpt.com#maintaining-declarations), [Section locks](https://github.com/agent-grounds/grund/blob/main/docs/functional-spec/FS-section-lock.md?utm_source=chatgpt.com), [Co-change recipe](https://github.com/agent-grounds/grund/blob/main/docs/user-facing/cochange.md?utm_source=chatgpt.com).

### **Drift — explicit freshness and reconciliation**

[Repository](https://github.com/fiberplane/drift?utm_source=chatgpt.com) · Zig

Drift binds documentation to code files, individual code symbols, and other documentation sections.

It maintains a lockfile recording the content fingerprint of each referenced target.

```
[[bindings]]
doc = "docs/auth.md"
target = "src/auth/provider.ts#AuthConfig"
sig = "1a2b3c4d5e6f7890"

[[bindings]]
doc = "docs/overview.md"
target = "docs/auth.md#authentication"
sig = "b3c4d5e6f7a8b9c0"
```

For supported programming languages, it hashes normalized syntax trees rather than raw source text. Formatting changes therefore don't necessarily invalidate documentation.

What I particularly like is its **relink gate**. When the source changes, the agent cannot simply refresh a stale fingerprint without acknowledging the need for review. It can update the documentation or explicitly confirm that the documentation remains accurate.

It also provides machine-readable drift reports with affected documents, anchors, reasons, and verification coverage.

**What we should borrow:** explicit dependency baselines, narrow anchors, review gates, machine-readable findings and visibility into what has not been checked.

Sources: [Agent skill](https://github.com/fiberplane/drift/blob/main/.claude/skills/drift/SKILL.md?utm_source=chatgpt.com), [Relink gate](https://github.com/fiberplane/drift/tree/main/examples/relink-gate?utm_source=chatgpt.com), [JSON report format](https://github.com/fiberplane/drift/blob/main/docs/check-json-schema.md?utm_source=chatgpt.com).

### **Comparison of the three projects**

| Capability                           | c-docc         | grund                         | Drift               |
| ------------------------------------ | -------------- | ----------------------------- | ------------------- |
| Documentation-to-document references | Yes            | Yes                           | Yes                 |
| Code-to-document traceability        | Reverse lookup | Explicit citations            | Reverse lookup      |
| Section-level addressing             | Yes            | Yes                           | Heading anchors     |
| Dependency change detection          | Recursive      | Structural and address checks | Direct fingerprints |
| Semantic consistency verification    | Manual review  | Not automated                 | Manual review       |
| Explicit reconciliation              | Yes            | Primarily structural          | Yes                 |
| Language independence                | Limited        | Broad                         | Broad               |
| Agent workflow guidance              | Limited        | Strong                        | Strong              |

The combination is interesting: **grund provides the structure, c-docc provides dependency-aware invalidation, and Drift provides the reconciliation workflow.**

We don't need to install all three. Their ideas can inform the maintainability component of `openspec-modular`.

# **2. Three approaches to maintainability**

There are three viable ways to keep a large collection of architectural knowledge current. They differ primarily in how maintenance is triggered, tracked and enforced.

## **Approach A — Change-driven maintenance**

Treat architecture updates as a normal part of every OpenSpec change.

This is the lightest approach and requires relatively little additional tooling.

### **Mechanism**

Every OpenSpec change identifies the architectural areas it affects.

```
architecture:
  reads:
    - execution.identity
    - execution.authority
  modifies:
    - execution.transitions
    - execution.preparation
```

The extension discovers the documents that reference the modified architectural areas and includes those documents in the design review.

**OpenSpec change**

Identifies affected architecture

**Impact analysis**

Changed documents and their consumers

Update affected design and specs

Update affected Beads tasks

**Review and archive**

The extension validates that references resolve and that identified architectural impacts have been addressed.

### **Role of Beads**

Architectural maintenance is treated as part of implementation work. If reconciliation requires substantial effort, create a bead for it.

For example, a change to the execution contract might produce work to update the contract, reconcile the transition model and reassess existing implementation tasks.

Those are ordinary Beads tasks, not records in another maintenance database.

### **Strengths and weaknesses**

| Strengths                        | Weaknesses                                           |
| -------------------------------- | ---------------------------------------------------- |
| Fits OpenSpec's native workflow  | Relies on agents identifying all affected areas      |
| Very little new infrastructure   | Out-of-band changes can escape detection             |
| Easy to understand and introduce | No durable dependency review baselines               |
| Natural Beads integration        | Difficult to establish completeness in large systems |

**Assessment:** Suitable for small and medium projects, but insufficient by itself for large, highly interconnected architectures.

The problem is that it assumes agents reliably perform the impact analysis. That assumption becomes increasingly questionable as the content grows.

## **Approach B — Dependency-aware freshness tracking**

This is the more mechanical approach inspired by c-docc, Drift and Doorstop.

Architectural documents declare governing dependencies. The extension records the exact revisions against which those relationships were reviewed.

### **Mechanism**

An architectural document might declare:

```
id: execution.transitions

requires:
  - execution.identity
  - execution.authority
```

The extension maintains a corresponding review record:

```
document: execution.transitions

reviewed:
  execution.identity: sha256:a218...
  execution.authority: sha256:b412...
```

If the authority document changes, the transition document's dependency becomes suspect.

It does not automatically mean the transition design is wrong. It means its compatibility with the new authority model has not yet been established.

### **Change propagation**

Direct dependency changes require review; indirect consumers are candidates for further impact analysis.

I would distinguish direct staleness from indirect impact.

Suppose B depends on A, and C depends on B. Changing A requires reviewing B, but C shouldn't automatically require a full review if B's governing contract remains unchanged.

This is similar to separating implementation changes from interface changes in a compiler's incremental compilation system.

Without that distinction, every change to a foundational principle could invalidate the entire architecture.

### **Reconciliation workflow**

```
openspec-modular impact execution.authority

openspec-modular validate --freshness

openspec-modular review execution.transitions
```

The proposed `review` operation would present:

- The affected document.
- The previous and current dependency content.
- The dependency path.
- Related specifications and beads.
- The outstanding review obligation.

The reviewer can update the dependent document, confirm that it remains correct with a reason, or defer reconciliation into explicitly tracked work.

Merely editing the document should **not** automatically refresh its review record.

### **Role of Beads**

This is where having Beads available makes a major difference.

The extension detects maintenance obligations, but Beads manages their execution when they cannot be resolved immediately.

For example:

```
Architecture update
  ├── Review transitions
  ├── Review preparation
  └── Reassess existing implementation
```

The extension associates generated maintenance beads with the original architectural change and the affected document IDs.

Existing open tasks can be updated or blocked where appropriate. Completed tasks are not automatically reopened; their previous evidence is assessed, and corrective work is created if necessary.

### **Strengths and weaknesses**

| Strengths                           | Weaknesses                                               |
| ----------------------------------- | -------------------------------------------------------- |
| Deterministic tracking              | Requires maintained dependency metadata                  |
| Works independently of agent memory | Content changes can cause false positives                |
| Localizes review effort             | Poorly chosen dependencies create excessive invalidation |
| Durable review state                | Cannot discover every implicit semantic relationship     |
| Excellent Beads integration         | Requires careful review granularity                      |

**Assessment:** This is the strongest foundational approach for OpenSpec Modular. It provides substantial automation without attempting to automate architectural judgment itself.

## **Approach C — Continuous semantic maintenance**

Use agents as architectural maintainers, with the extension identifying and preparing relevant review work.

Unlike approach B, this attempts to discover inconsistencies that were not captured in explicit dependency metadata.

### **Mechanism**

Changes to architecture, specifications, implementation and Beads generate candidates for semantic review.

An architectural maintenance agent receives a bounded package containing:

```
Review package
├── Changed design or code
├── Previous version and diff
├── Governing architectural context
├── Explicit dependencies
├── Potentially related documents
├── Relevant specifications
└── Affected Beads tasks
```

Potential relationships can be discovered through terminology, references, code symbols, search and existing dependency information.

The reviewing agent classifies its findings.

| Finding                             | Action                              |
| ----------------------------------- | ----------------------------------- |
| Outdated architectural description  | Propose documentation correction    |
| Implementation violates design      | Create implementation correction    |
| Conflicting accepted decisions      | Request architectural resolution    |
| Duplicate governing knowledge       | Propose consolidation               |
| Missing dependency                  | Add a reviewed dependency reference |
| Invalid implementation milestone    | Revise affected Beads work          |
| Oversized or poorly scoped document | Propose structural refactoring      |

The extension doesn't need to provide its own LLM execution infrastructure. Your existing coding agents can perform this work using a maintenance skill and context packages prepared by `openspec-modular`.

### **Role of Beads**

Beads acts as the maintenance queue.

Instead of instructing an agent to audit an entire repository in one session, create bounded review tasks associated with specific architectural areas.

```
Architecture maintenance epic
├── Review execution contracts
├── Review participant lifecycle
├── Consolidate duplicated guarantees
└── Check persistence implementation
```

Independent areas can be reviewed in parallel, and Beads preserves progress across sessions.

### **When to run maintenance**

I would make this event-driven, rather than continuously launching expensive repository-wide audits.

Useful triggers include substantial architectural revisions, major milestones, repeated inconsistency findings, changes to cross-cutting guarantees, and preparation for archival.

### **Strengths and weaknesses**

| Strengths                                | Weaknesses                                    |
| ---------------------------------------- | --------------------------------------------- |
| Can discover missing dependencies        | Higher token and execution cost               |
| Can identify semantic contradictions     | Nondeterministic findings                     |
| Can improve documentation organization   | Risk of unnecessary rewrites                  |
| Handles implicit architectural knowledge | Requires review of proposed corrections       |
| Uses existing agent infrastructure       | Difficult to establish comprehensive coverage |

**Assessment:** Extremely useful as a supplementary maintenance mechanism, but too unreliable and expensive to serve as the primary consistency model.

I would specifically avoid allowing maintenance agents to silently rewrite accepted architecture to match implementation. The implementation could be wrong.

# **3. Weighing the approaches**

Illustrative suitability assessment — architectural judgment, not measured benchmark results. Higher is better.

**Low maintenance overhead**

A

5/5

B

4/5

C

2/5

**Scalability to large architectures**

A

2/5

B

5/5

C

4/5

**Deterministic tracking**

A

2/5

B

5/5

C

1/5

**Discovering implicit inconsistencies**

A

2/5

B

2/5

C

5/5

**Native OpenSpec workflow fit**

A

5/5

B

5/5

C

4/5

**Beads integration**

A

4/5

B

5/5

C

5/5

**Implementation simplicity**

A

5/5

B

4/5

C

3/5

A — Change-driven

B — Dependency-aware

C — Semantic maintenance

I would choose **B as the primary maintainability mechanism, A as the normal workflow, and C as the supplementary review mechanism.**

These aren't mutually exclusive systems. Each addresses a different limitation.

| Approach | Responsibility in the extension                                      |
| -------- | -------------------------------------------------------------------- |
| A        | Establish when maintenance happens during normal development         |
| B        | Track what needs maintenance and whether it has been reviewed        |
| C        | Resolve difficult inconsistencies and discover missing relationships |

# **4. Handling content growth itself**

Freshness tracking is only part of the solution. We need to prevent documentation from becoming unmanageable in the first place.

I would introduce a hierarchical model in which architecture is divided into progressively discoverable areas.

```
architecture/
├── index.md
├── principles.md
├── execution/
│   ├── index.md
│   ├── contract.md
│   ├── authority.md
│   └── transitions/
│       ├── index.md
│       ├── admission.md
│       ├── lifecycle.md
│       └── restoration.md
└── persistence/
    ├── index.md
    └── ...
```

An area can grow from one document into an entire collection without changing its role within the architecture.

### **4.1. Stable addressing**

Borrowing from grund, support identifiers below the document level.

```
execution.transitions
execution.transitions#admission
execution.transitions#restoration
```

The physical file location is not the identity.

If `restoration` eventually becomes its own document, existing references should retain their meaning through a preserved ID or explicit migration mapping.

I would not require IDs for every paragraph. Only independently referenced or governed sections need one.

### **4.2. Generated navigation**

Each architectural area has a generated inventory containing its documents, section identifiers, summaries, relationships and maintenance state.

For example:

| ID                      | Topic             | Context size | Review state  |
| ----------------------- | ----------------- | ------------ | ------------- |
| `execution.authority`   | Authority model   | 2,100 tokens | Current       |
| `execution.transitions` | State transitions | 4,800 tokens | Review needed |
| `execution.admission`   | Run admission     | 1,600 tokens | Current       |
| `execution.restoration` | State recovery    | 3,200 tokens | Unreviewed    |

*Illustrative example.*

This should be generated from document metadata and review records, not another manually maintained index.

Architectural overviews can still be authored by agents where meaningful, but they shouldn't duplicate all the underlying guarantees.

### **4.3. Progressive disclosure**

Extend the previously proposed context command with three retrieval levels.

```
openspec-modular context execution --index
openspec-modular context execution.transitions --contract
openspec-modular context execution.transitions --full
```

| Mode     | Content                                                   |
| -------- | --------------------------------------------------------- |
| Index    | What exists, where it belongs and how to retrieve it      |
| Contract | Governing guarantees and boundaries                       |
| Full     | Detailed mechanisms, rationale and supporting explanation |

This borrows from both grund and Living Docs.

An agent designing another subsystem may need the execution contract without needing every detail of execution scheduling.

That also helps with dependency invalidation: a consumer of the execution contract should not necessarily become stale whenever some internal execution detail changes.

### **4.4. Documentation refactoring**

The maintenance skill should recognize structural problems, not just stale content.

Potential indicators include oversized retrieval units, duplicated guarantees, excessive dependency fan-out, ambiguous ownership, and documents containing multiple unrelated concerns.

The extension can report these indicators mechanically. An agent can then determine whether the document needs to be split, merged, consolidated or left alone.

Document size should be a heuristic, not a hard correctness requirement. We don't want to replace one 130k-token document with 500 tiny files that nobody can navigate.

# **5. Integrating architecture, specifications, code and tasks**

I would extend the previous metadata model to distinguish three categories of relationships.

```
id: execution.transitions

requires:
  - execution.authority
  - execution.identity

specs:
  - run-participant-state

implementation:
  - src/execution/transitions.py
  - src/execution/authority.py
```

Beads tasks reference the relevant design IDs and specification requirements.

These relationships have different semantics.

**Architectural purpose and principles**

**Architecture**

How

**Specifications**

What must hold

**OpenSpec change + Beads**

Work required to realize the design

Implementation

Verification

**Reverse impact analysis**

Changes at any layer identify affected records without automatically redefining their authority.

For example:

| Changed artifact         | Potential consequence                                     |
| ------------------------ | --------------------------------------------------------- |
| Architectural contract   | Review dependent design, specs and work                   |
| Behavioral specification | Review architecture, implementation and tests             |
| Code                     | Check compatibility with referenced design and specs      |
| Bead scope               | Check that implementation obligations are still preserved |
| Research conclusion      | Determine whether a design revision is warranted          |
| Document location        | Validate and maintain references                          |

Crucially, a source code change and an architecture change are not interchangeable.

If code contradicts the architecture, the maintenance system should detect the discrepancy, not assume the architecture is stale and rewrite it to match.

Similarly, unimplemented target architecture must not be flagged as incorrect merely because the implementation is incomplete.

# **6. Tracking maintenance state**

I would maintain three distinct kinds of state, rather than trying to combine everything into a single document status.

| State dimension            | Example states                 |
| -------------------------- | ------------------------------ |
| Architectural authority    | Proposed, accepted, superseded |
| Consistency review         | Unreviewed, current, suspect   |
| Implementation realization | Planned, partial, realized     |

An architecture document can therefore be accepted, internally consistent and only partially implemented.

That's perfectly valid during a large rework.

## **What lives where?**

```
openspec/
├── architecture/
│   ├── ...                 # Canonical knowledge
│   └── decisions/
├── changes/
├── specs/
└── .modular/
    └── reviews/
        ├── execution.authority.yaml
        └── execution.transitions.yaml

.beads/
└── ...                     # Maintenance and implementation work
```

I would keep review records sharded by document identity instead of maintaining a single enormous lockfile. Grund's section-lock implementation provides useful precedent here.

This reduces merge conflicts when multiple agents are reviewing different architectural areas.

The distinction between durable and generated information matters:

| Information                          | Storage                    |
| ------------------------------------ | -------------------------- |
| Architectural content                | Git-tracked Markdown       |
| Declared dependencies                | Document metadata          |
| Reviewed dependency fingerprints     | Git-tracked review records |
| Historical design                    | Git and decision records   |
| Outstanding maintenance work         | Beads                      |
| Implementation progress              | Beads                      |
| Search indexes and dependency graph  | Reconstructable cache      |
| Current freshness and impact reports | Computed                   |

We should never manually maintain a status dashboard that duplicates information already available from the documents and Beads.

# **7. Make Beads the maintenance scheduler**

This is probably the most important difference between our extension and the three projects you linked.

They detect problems with living documentation. We already have a system for **acting on those problems over time**.

Consider a design revision affecting twelve documents.

It should not necessarily force the current agent to review all twelve immediately.

The extension should classify the findings and distinguish:

| Finding                                      | Handling                                 |
| -------------------------------------------- | ---------------------------------------- |
| Broken required reference                    | Fix immediately                          |
| Direct conflict in governing design          | Reconcile before affected implementation |
| Potential inconsistency in another subsystem | Queue a review bead                      |
| Outdated non-governing explanation           | Normal maintenance backlog               |
| Structural improvement opportunity           | Optional refactoring bead                |
| Implementation no longer satisfying design   | Corrective implementation bead           |

This allows maintenance to scale without stopping unrelated development.

### **Example workflow**

1. **Architectural change accepted**

   Update the canonical document through the applicable OpenSpec change.
2. **Extension calculates impact**

   Identify changed contracts, suspect dependency reviews and affected work.
3. **Immediate reconciliation**

   Resolve direct contradictions and dependencies necessary for current implementation.
4. **Beads captures remaining work**

   Create or update maintenance tasks for additional affected areas, deduplicated against existing findings.
5. **Agents execute bounded reviews**

   Each agent receives the affected documents and relevant changes, rather than the whole architecture.
6. **Review records updated**

   Record the exact reviewed versions, resolve findings and close completed maintenance beads.

Repeated validation should not continually create duplicate beads. Each maintenance finding needs a stable identity tied to the affected dependency or consistency obligation.

The extension detects and reconciles findings. Beads owns scheduling, prioritization, dependencies and work completion.

# **8. Hooks and maintenance integration**

Extend the previously agreed lifecycle hooks to incorporate maintenance.

| Trigger               | Maintenance action                                               |
| --------------------- | ---------------------------------------------------------------- |
| Session start         | Prime current work and relevant unresolved findings              |
| Context compaction    | Restore selected architectural context                           |
| OpenSpec proposal     | Discover architecture likely to be affected                      |
| Design edit           | Calculate changed dependencies and impact                        |
| Bead creation         | Check architecture and specification references                  |
| Bead selection        | Check whether governing context is still current                 |
| Implementation review | Inspect code-to-design drift                                     |
| Bead closure          | Check applicable maintenance obligations                         |
| Git commit / CI       | Validate structure and configured freshness requirements         |
| OpenSpec archive      | Reconcile persistent design and validate outstanding obligations |

I would not perform expensive semantic reviews on every tool call.

Hooks should primarily run inexpensive deterministic operations. Larger maintenance reviews are explicit agent work, represented in Beads.

For ordinary changes, most hooks should either do nothing or check a small number of references.

For architectural changes, they provide progressively more context and stronger maintenance checks.

# **9. Controlling the maintenance burden**

A badly designed dependency system could create more work than the original documentation.

I would establish the following constraints in OpenSpec Modular.

| Risk                                                | Mitigation                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| Every link becomes a review obligation              | Distinguish governing dependencies from informational references |
| Every small edit causes invalidation                | Normalize formatting and use section-level fingerprints          |
| Recursive dependency explosions                     | Propagate direct staleness separately from indirect impact       |
| Endless maintenance beads                           | Deduplicate findings and resolve cheap reviews inline            |
| Repeated manual metadata updates                    | Generate indexes, backlinks and reports                          |
| Agents blindly refresh fingerprints                 | Require explicit reconciliation evidence                         |
| Agents rewrite architecture to match bugs           | Preserve architectural authority                                 |
| Different agents modify shared state simultaneously | Shard review records and validate against current revisions      |
| Incomplete dependency coverage                      | Targeted semantic maintenance reviews                            |
| Constant full-project review                        | Incremental checks and bounded review packages                   |

One particularly important principle: **the cost of changing a localized architectural concept should primarily depend on its actual consumers, not the total size of the documentation collection.**

We cannot guarantee that through prose conventions alone, but explicit relationships and incremental review tracking make it achievable in many cases.

# **10. Additions to the original proposal**

The overall extension architecture remains unchanged. This introduces a dedicated maintenance capability inside it.

```
openspec-modular/
├── schemas/
├── skills/
├── hooks/
├── src/
│   ├── cli/
│   ├── documents/
│   ├── authority/
│   ├── dependencies/
│   ├── context/
│   ├── validation/
│   ├── maintenance/
│   │   ├── fingerprints
│   │   ├── freshness
│   │   ├── reviews
│   │   ├── impact
│   │   └── findings
│   └── integrations/
│       ├── openspec/
│       └── beads/
└── tests/
```

Extend the existing CLI rather than introduce another tool:

| Command    | Responsibility                                        |
| ---------- | ----------------------------------------------------- |
| `prime`    | Include relevant maintenance state                    |
| `index`    | Show architecture inventory                           |
| `search`   | Discover authoritative content                        |
| `context`  | Resolve applicable knowledge and outstanding reviews  |
| `impact`   | Determine affected documents, specs and work          |
| `validate` | Check structure and freshness                         |
| `status`   | Summarize architecture health and unresolved findings |
| `review`   | Present and record dependency reconciliation          |
| `maintain` | Prepare bounded maintenance work for agents and Beads |

These commands are proposed extension functionality, not currently available OpenSpec commands.

## **Implementation priorities**

| Component                                      | Priority |
| ---------------------------------------------- | -------- |
| Hierarchical architecture areas                | P0       |
| Stable document and optional section IDs       | P0       |
| Generated navigation and reverse references    | P0       |
| Governing dependency relationships             | P0       |
| Dependency fingerprints and review records     | P0       |
| Explicit reconciliation workflow               | P0       |
| Beads references and maintenance work tracking | P0       |
| Incremental change-based validation            | P1       |
| Maintenance skill and semantic review packages | P1       |
| Optional code-symbol anchors                   | P1       |
| Advanced transitive code dependency analysis   | P2       |

I would move basic dependency freshness into P0. After examining these projects, I consider it sufficiently important and technically straightforward to include from the beginning.

Advanced AST-level dependency tracking, as implemented by c-docc and Drift, can come later. Architectural document-to-document freshness provides immediate value without requiring language-specific code analyzers.

## **Overall recommendation**

The complete OpenSpec Modular model should now have four complementary capabilities:

**Modular architecture**

Manage the structure and growth of design knowledge.

**Context management**

Deliver governing knowledge when agents need it.

**Living documentation**

Track dependency changes, reviews and architectural freshness.

**Lifecycle integration**

Connect maintenance with OpenSpec changes and Beads work.

The main insight from inspecting c-docc, grund and Drift is that we shouldn't rely on agents maintaining a large collection of documentation through general instructions alone.

We should make **documentation maintenance an explicit, incremental part of development**, with mechanically detectable obligations, durable review state and Beads handling the work that cannot be completed immediately.

That gives us something capable of scaling beyond individual features and even beyond individual architectural reworks, while keeping the existing OpenSpec and Beads workflow intact.

*Research limitation:* I inspected the three projects' repositories, documentation, review formats, and relevant implementation and integration material, but did not execute their binaries. The proposed integration and suitability ratings are architectural assessments, not experimentally validated results.

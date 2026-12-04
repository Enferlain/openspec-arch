# Rework model strategy trainer: design (excerpt)

Excerpt of sd-scripts `openspec/changes/rework-model-strategy-trainer/design.md` at c6367d93: decisions D6-D8 and D19, verbatim.

### D6. One run authority owns participant and relationship state

The Q1–Q5 conclusions are carried forward as one coherent rule set.

This authority owns the governed semantic section of the broader run-state
aggregate described in D5. It does not thereby own Trainer progress, input
resources, optimizer/backend objects, accepted-operation state, capability
state, or observation buffers. Cross-section publication uses an explicit
coordinator; it does not collapse those owners into the participant authority.

#### Identity

- An authored participant key is an address within the strategy. It is not a
  role, runtime identity, or claim that two runs contain the same participant.
- Within one logical run authority, one authority-established participant
  reference permanently identifies exactly one participant incarnation.
- Materialization, compatible replacement, preparation, wrapping, casting,
  compilation, and route rebinding preserve that reference.
- Retirement closes current use but preserves the same historical meaning.
  A retired reference is never revived or reassigned.
- A new authority, redeclaration, or incompatible replacement creates a new
  reference. Descent is recorded separately as lineage or succession.
- Separately declared teacher and student participants remain distinct even
  when initialized from one source. The words "teacher" and "student" may
  instead name two execution roles of one participant, or an upstream source
  that is not live in the current run; role labels do not establish participant
  identity. Backend replicas and composite handles do not become participants.

#### Routes and views

- Componenthood does not imply executability.
- An execution-capable participant normally has one authoritative `normal`
  route. A selected capability may require another named route only for a
  materially different callable/preparation representation.
- Each participant/route pair has exactly one current binding.
- Original, unwrapped, inspection, metadata, and artifact access are typed
  views rather than competing execution routes.
- Independently evolving state requires another participant. A derived route
  may remain under one participant only with explicit refresh or
  synchronization semantics.

#### Transitions and state axes

These operations remain distinct: declaration, materialization, bound-state
replacement, route rebinding, relationship transition, arrangement amendment,
and merge/fold. Participant lifecycle, optimization selection/trainability,
and relationship lifecycle are separate axes.

Ordinary authored adapters are declared participants before materialization.
Constructing their state is not arrangement addition; attachment changes a
relationship; an injected submodule is not automatically another participant;
merge/fold is a semantic transition with lineage and optional retirement.

#### Authority and freshness

One contract-governed authority owns canonical participant, relationship,
binding, route, view, revision, dependency, and freshness state. Producers
submit typed proposals through one writer protocol. The authority evaluates the
prospective complete state and atomically publishes or rejects it.

Participant binding, relationship, and route state have independent revisions.
An atomic authority snapshot is the conservative default dependency for a
projection that declares nothing narrower. A later implementation may retain a
projection across unrelated transitions only through an explicit valid
dependency set. No stale route or view remains current by caller convention.

Consumers receive scoped, coherent projections. Trainer infrastructure sees
only preparation/optimization meanings; accepted behavior sees only its
authorized state; persistence sees product-specific state; metadata and
observability see facts/history rather than unrestricted live objects.

### D7. One revisioned obligation set governs initial realization and later transitions

The accepted arrangement records the participant, relationship, route,
readiness, result, and cross-concern obligations established when the complete
authored strategy passes fulfillment. This is the authoritative interpretation
of the general contract for that arrangement revision. Ordinary authors do not
restate the normal validity rules for known implementations, and downstream
stages do not independently derive compatibility rules from the authored
strategy. The exact representation and placement of conformance logic remain
open; initial realization and later transitions consume the same authoritative
obligations.

During initial realization or a later transition, a materialization or
replacement proposal supplies:

```text
target accepted identity
transition kind and proposal/attempt identity
expected participant/dependency revisions
concrete candidate
typed evidence required by the accepted contract
```

Evidence is defined by the applicable contract and known/custom conformance
boundary. It is not an unrestricted fact dictionary, a universal model-kind
union, a role lookup, or a Boolean supplied by the producer. The authority
constructs the prospective state, applies the accepted obligations, verifies
revisions, and publishes or rejects the whole transition.

The obligation set is authoritative and revisioned rather than independently
mutable or permanently frozen. A permitted arrangement amendment is one the
accepted strategy declares (D17). Fulfillment derives its obligations under
the same contract and execution/ownership profile, and the amendment
brings them into force and evaluates them. Every proposal and derived projection identifies
the exact authority and obligation revisions on which it depends. Evidence is
checked at its earliest authoritative availability; initial realization and
continued enforcement differ in lifecycle and continuity constraints, not in
their source of contract meaning.

Deferred state is represented as declared-but-unbound under an accepted
readiness rule, not as a fake `None` candidate. Replacement preserves identity
only while the candidate continues to fulfill the same accepted participant
meaning. Otherwise the authority requires retirement and declaration of a new
incarnation.

Concrete envelopes, generics, and class names are production code design. The
authority and enforcement direction are settled.

### D8. Preparation is one coherent job with two failure paths

Preparation is part of governed realization, not work performed after a run has
already been declared concretely verified. One preparation attempt is derived
atomically from coherent accepted state and its exact obligation revision.
It contains every participant required by the requested preparation, including
frozen participants that still need movement, casting, wrapping, sharding, or
compilation. One job may perform multiple ordered or joint backend calls.

The result separates:

1. route rebinding proposals owned by the run authority;
2. typed access views owned by the run authority;
3. optimizer/scheduler runtime owned by Trainer optimization;
4. backend coordination state owned by Trainer/runtime infrastructure; and
5. source revisions, constraints, guarantees, facts, and structured failures.

Training-side preparation coordination derives the coherent job from the
accepted requirements and one current authority projection, directs the
permitted backend work, and coordinates final installation across the
authority-owned and Trainer-owned surfaces. The run authority evaluates and
publishes its routes and views; Trainer optimization and backend owners install
their runtime state as part of the same logical publication. The coordinator
has no separate binding map or compatibility rules. Its Python location and
API remain for G5. Neither surface may publish its portion independently and
then ask the other to catch up.

All ordinarily fallible work—backend operations, component-specific
preparation, candidate assembly, rank agreement, evidence collection,
obligation evaluation, and freshness validation—happens before final
publication. The complete result is checked against the same run-specific
obligation revision from which the attempt was derived. Final publication is
an unobservable installation of already-built, already-validated state. It
does not call expected-fallible external work or observation callbacks.

Replacement-only work is optimistic: on failure, discard the unpublished
candidate and keep old guarantees that remain valid. Destructive in-place work
has a necessary earlier safety transition: before mutation, an
authority-recognized attempt withdraws every affected guarantee. Failure leaves
those guarantees withdrawn until accepted replacement or re-establishment;
arbitrary external mutation is not “rolled back” by restoring flags.

An inseparable backend group remains Trainer coordination state, not a
participant. A later job may replace, expand, or merge complete overlapping
groups but may not omit an existing overlapped member. Retiring one member
evicts the group and withdraws the other members' prepared guarantees until a
coherent rebuild.

Relationship-dependent prepared views are invalidated for every relevant
relationship revision path. Relationship state cannot change while an endpoint
is under destructive preparation. A destructive attempt also outranks older
optimistic candidates; those candidates cannot restore its withdrawn state.


### D19. Run state types

This decision answers task 5.1. It gives run state concrete types: an owner
pattern shared by every owner of run state, and the run authority's instance
of it. D20 gives Trainer optimization's instance for task 5.2. Both decisions
are written against D15–D18, so they already include the reconciliation that
the G5 gate requires of independently developed shapes.

The names follow the design's vocabulary (D6–D9, D16). Classes from the
research candidates, such as `Stamp`, `Image`, `RunState`, `UnitRuntime` and
`UnitOutcome`, remain evidence and do not carry over. The fields named here
are the ones the settled rules require, and D21 places them in modules.
This decision also answers three deferred production-shape choices: the type
names, how references are represented, and installation as a generation
switch over immutable sections.

#### What changes, and how often

Participants and optimization units have the same four layers, and each layer
changes at its own rate:

| Layer | Participant | Optimization unit | Changes when |
| --- | --- | --- | --- |
| Identity | A reference to one incarnation | A reference to one incarnation | Never. A change of identity creates a new incarnation |
| Meaning | The declaration: what it is and how it materializes | The definition: members, groups and policies | A governed change: rare, checked and all-or-nothing |
| Realization | The binding, which is the loaded state, and the routes and views prepared from it | The prepared unit: optimizer, scheduler and groups | A materialization or preparation attempt |
| Live state | The numeric version: which weights | Progress, optimizer state and the gradient window | Every step, through an update lease (D16); the authority's records stay unchanged |

An optimizer step changes live state only. The authority's records change
when meaning or realization does: on materialization, bound-state
replacement, attachment, preparation, retirement and restoration. Those
happen at startup, at governed transitions and on resume, outside the hot
path, so the authority can check every change in full.

#### Where the IR system meets these types

These types realize what the accepted strategy declares:

- Participants are the strategy's participant declarations, such as
  `iro.resource @unet : participant`, and units are its `iro.train.unit`
  operations. At the start of realization the Trainer creates the run
  authority from those declarations (D17). Trainer optimization reads its
  unit definitions from the same strategy (D20).
- The run authority and Trainer optimization are owners at D16's owner seam.
  When the run reaches `iro.access %unet protected_current`, the
  coordinator obtains the lease from the authority's current generation.
  `iro.train.contribute` and the end of a window go to Trainer
  optimization's owner protocol (D17).
- A governed change and a resume cut appear in strategies as the planned
  `iro.transition` and `iro.cut` words. At run time they are a `Transition`
  and each owner's cut state.
- The IR system never holds live objects (D15). It refers to state through
  references, versions and dependencies, which access and admission check.

#### The owner pattern

Every owner of run state uses the same shared types: the run authority,
Trainer optimization, and later owners such as a capability's
implementation. A new owner fills these types in and adds no machinery to the
run-state layer (D15).

| Type | What it is |
| --- | --- |
| Reference | One incarnation of something an owner manages, as an opaque value made of the run identity, a kind and a serial number. Only its owner creates one, by minting it or by restoring it from a cut; other code only compares references, and none is ever reused, across restorations too (Identities across restoration, below). The authority mints the run identity when the accepted run seeds it (D17), and mints `ParticipantRef` and `RelationshipRef`; Trainer optimization mints `UnitRef` (D20). Cuts and facts store a reference as a string of its three parts and parse it back exactly. |
| `Version` | Which state a use saw: a reference, the revision of what is bound and a numeric version. Snapshot reads return it, produced items carry it as provenance, and stream admission policies compare it with the current version (D16). At the owner seam, the reference's serial number is the version's incarnation, the binding revision its version lineage and the numeric version its ordinal, with the resource's name as owner. The numeric version is never reused within an incarnation: a version also names the continuation it was issued in, so a restored run's new versions never equal those of a continuation it abandoned (Identities across restoration, below). Versions from different incarnations, or from either side of a bound-state replacement, are therefore incomparable, and admission gives them its explicit disposition instead of comparing them (D14). The version lineage is unrelated to a participant's lineage, which records succession (below). |
| `Dependencies` | What a projection or prepared realization relies on. The default is its whole source section; an exact set of revisions is the narrower alternative (D6). |
| Evidence | A typed value, one kind per obligation kind, declared beside the evaluator that judges it (D18). Each value records the attempt that produced it and the revisions it was produced under. A producer's own claim, or a Boolean, is never evidence. |
| Attempt | A governed job's identity, its basis (the revisions it started from) and whether it replaces state or mutates it in place. Its result is bound to it. `MaterializationAttempt` and `PreparationAttempt` are the two kinds. |
| `Generation` | The coherent published state: one section per owner, under a generation number. |
| `Publication` | The single swap that installs the next generation. |
| Cut state | An owner's part of a coherent recoverable cut (D16's `cut`; G4.4), with the identities and revisions its continuation needs. |

#### Publication

Each owner builds and checks its section of the next generation off to the
side: the authority its records, Trainer optimization its prepared units, and
backend coordination its wrappers and inseparable groups. One `Publication`
then installs every section by swapping the current generation. Every
fallible step has already run, so the swap does no fallible work and calls no
observers (D8).

- **Reading.** Code holds a generation without locking. A freshness check
  compares revision numbers, so routine checks at boundaries stay cheap
  (G3.7). A lease taken from one generation stays valid for its scope. A
  publication that conflicts with an outstanding protected use waits for it,
  is rejected or uses supported isolation (`training-runtime-preparation`).
  A reservation held for a pending request counts as outstanding use here
  (D14). The IR runtime enforces this, because only it sees reservations: a
  publication while the run executes enters through the runtime as the
  planned `transition`, an exclusive use of what it changes, which waits for
  readers, writers and reservations as an owner update does. The run
  authority also refuses to publish over a lease it still has outstanding,
  so a publication that bypasses the runtime fails instead of racing a use.
  While an executable run executes, two rules hold. What may change is only
  what the accepted arrangement declares: a declared transition, or the
  refresh or re-preparation a route's declared refresh rule calls for; a
  change the strategy does not declare is refused. How it enters is only
  through that path, as an exclusive use, so no publication races a use.
  Until the path exists (`tasks.md` 27.1, or section 29 if its resource
  management needs re-preparation during a run), nothing publishes while a
  run executes, declared refreshes included; tests drive the authority's
  transitions directly, outside execution. A participant's device storage
  leaving the device between uses is the runtime's movement of storage, not
  a change to the records (D15), and is not affected.
- **Withdrawal.** Each owner's section can withdraw the realizations that
  depend on changed revisions without fallible work. An authority transition
  and the withdrawals it causes therefore publish in one generation, and
  dependent work pauses until a preparation attempt publishes replacements
  (G3.5).
- **Layering.** `Generation` lives in the run-state layer, and owners register
  their section types with it. Training-side preparation coordination drives
  publication for training runs (D8). A workflow without training has no
  optimization section, and the run-state layer never imports training (D15).
- **Ranks.** Every rank publishes the same sequence of generations with the
  same revisions; only process-local objects differ. A publication swaps only
  after rank agreement, in the collective order that D15 requires. A rank lost
  at the swap aborts the in-process run, and recovery goes through
  restoration.
- **Concurrency.** Each section has one writer, published sections never
  change in place, and the swap is a single store. Correctness therefore does
  not depend on the GIL. The types hold live objects without importing Torch.
  Facts about a loaded object come from three places, and none of them is
  the authority (D15): a component's implementation says which of its
  objects are the participant's state, as plain library code with nothing of
  the IR system in it; the device adapter says which backing storage every
  tensor reachable from the bound object physically occupies, as Torch-free
  values; and the check that a loaded object matches its
  component's declaration is plain library code, selected together with the
  materializer when the run is composed. The materialization attempt
  records what they return as evidence, and the authority judges it. An
  owner never reads or copies device storage itself; the runtime queues
  those copies on the device's stream (D15).

#### The run authority's records

| Type | What it is |
| --- | --- |
| `Participant` | The authority's record: reference and authored address, declaration, lifecycle (declared, bound or retired), binding, routes, views and lineage |
| `Binding` | A participant's bound state: the loaded object, its binding revision and the evidence it was accepted with |
| `Route` | A named way to call the participant, such as `normal` or a route that a capability needs: its current prepared callable, route revision, dependencies and refresh rule. Its dependencies include participants that act inside this one through a relationship, and an access through the route covers them (D16; Protection through a route, below) |
| `View` | A typed, revision-pinned look at one participant that is not a route: original, unwrapped, inspection, metadata or artifact |
| `Relationship` | Reference and address, endpoints, kind, operational state, revision and history. It changes independently of its endpoints |
| `TargetRef` | A reference into a participant's structure: the participant, the selected component, module or parameter substructure, its public selector and any declared component provenance. It holds no live object (`optimization-target-refs`). Where `expand-model-metadata-identity-and-structure` has resolved them, it also carries optional catalog and structural path associations, which never replace the semantic identity. Optimization, PEFT targeting and persistence share it, and sharing it makes none of them the owner of targeting (D12) |
| `Obligations` | The obligation set at its revision. Each entry names its subject, the readiness checkpoint at which it must first be fulfilled, the evidence kind it needs, its evaluator and the strategy location it came from (`training-contract`). The run authority judges the obligations of participants and relationships, the owner of any other resource judges that resource's, and the IR runtime judges lifecycles |
| Authority section | The authority's part of a generation: these records at one authority revision. The specs call it the authority snapshot |

Five details follow from D6 and D7:

- "Binding" means only the bound state (D16). D6's one current binding per
  participant/route pair is one current prepared callable per route over the
  participant's single binding.
- A state-only participant, such as an injected adapter, has no route; its
  state is reached through the routes that depend on it (D16). An adapter
  that is called on its own has a route like any participant. A derived
  route under the same participant states its refresh rule.
- `declared` is D7's declared-but-unbound state. It is never a fake `None`
  candidate.
- Lineage records succession, merge or fold, and initialization from another
  run's artifact, separately from identity.
- A participant's storage is its own. A participant is the identity of its
  state: its versions, its protection, its in-place preparation and its
  leaving the device all assume that no other participant's objects share
  its backing storage, on any device. Two participants over shared storage
  would be one state under two identities, so the authority refuses a
  materialization or bound-state replacement whose storage shares backing
  storage with another participant's, and the refusal names the declared
  ways to share state: one participant with several routes or views, a
  relationship through which one participant acts inside another, or the
  shared part as its own participant that both use (D18). Storage shared
  within one participant, such as tied weights, is that participant's own.
  Reaching storage is not owning it: the authority sorts each storage
  reachable from a bound object into the participant's own (in its state
  listing), another participant's reached through a declared relationship
  through which one acts inside the other, as a host and its injected
  adapter reach each other's tensors, which is access and covered by
  protection through the route, or neither, which is an undeclared alias
  and refused. Two participants' own storage overlapping is refused as
  shared ownership. A case that none of these can express would change what a participant's
  identity means, and is settled in the design, not added as a relationship
  kind.

#### Protection through a route

An access through a route covers the participants that act inside it
through a relationship (the `Route` record's dependencies). Which ones it
covers is a fact of the prepared route, not of the strategy alone: it
depends on the relationship's kind, on its current operational state and
on the route, so a route that bypasses an adapter does not cover it. Each
layer does one part:

- **Verification** computes, from the declared relationships, every
  participant an access through each route could cover. It uses that bound
  to find what would conflict, such as an activity that holds a protected
  lease through `@unet`'s route and then updates `@lora`, which would wait on
  itself, and refuses it before the run. Before relationship states can
  change during a run (`tasks.md` 27.1), the bound comes from the declared
  starting states and is exact. With transitions, verification reasons per
  stage from the declared transitions; the bound is a check, never the
  definition of coverage, and must not refuse arrangements whose
  relationship states exclude each other.
- **The authority** grants a lease through a route together with what the
  prepared route covers, each covered participant at its version, all from
  the lease's own generation. It refuses to publish a prepared route whose
  coverage exceeds what the declared relationships permit.
- **The runtime** protects the whole coverage as one admission with the
  access's other leases, records the covered versions with the access's
  results as their provenance, keeps the protection while a retained result
  or a delayed backward keeps the lease and until the work is physically
  complete, and holds the covered versions in request-time reservations and
  snapshots, so a request made at step N reads the adapter's state at step N
  too. A participant both named in an access and covered by one of its
  routes is protected once, in the stronger of the two modes. The reference
  semantics state the same rules.

A relationship transition changes coverage only by publishing, which waits
for outstanding leases through the affected routes, so a grant's coverage
never races a change to it.

#### Changing the records

Producers never write records. They submit a `Transition`, the typed proposal
that D7 describes: the target identity, its kind, the attempt identity, the
expected revisions, the candidate and the evidence. The authority builds the
prospective section, checks the expected revisions and runs the evaluator of
every affected obligation. It returns `Published`, with the new revisions and
the realizations that the change invalidates, or `Rejected`, with diagnostics
and no change.

The kinds are a closed set: D6's operations plus D8's withdrawal.

| Kind | Effect |
| --- | --- |
| Declaration | Creates a declared, unbound incarnation of a participant or relationship that the accepted strategy declares. The authority seed supplies the initial ones; a later one is a successor at a declared address, never a new declaration (D17) |
| Materialization | Gives a declared participant its first binding |
| Bound-state replacement | Installs a new binding that still fulfills the participant's accepted meaning; otherwise the participant is retired and a successor incarnation is declared at an address the strategy declares |
| Route rebinding | Installs a route's new prepared callable |
| Relationship transition | Changes a relationship's operational state |
| Arrangement amendment | Applies a change the accepted strategy declares as a `transition`, such as retiring participants and declaring their successors together. It brings the obligations that fulfillment derived for that change into force in the same transition and never derives new ones (D17). The accepted run's record of each declared change and its obligations comes with the `transition` word (`tasks.md` 27.1), and this kind with it; the revision, invalidation and all-or-nothing publication it uses are built with the other kinds |
| Merge or fold | Folds one participant's state or effect into another, with lineage and optional retirement |
| Retirement | Ends current use of a participant or relationship; its reference and history remain |
| Withdrawal | Withdraws guarantees before destructive work, under the attempt's own identity (D8) |

#### Attempts

A `MaterializationAttempt` runs declared materializers, such as loaders, as
one governed job. One materializer may supply several participants, and one
that needs another participant's loaded structure reads its inspection view
(D17). Its basis records the authority and obligation revisions it
started from. It produces materialization or bound-state replacement
transitions with their evidence. Loading weights into an existing bound
object is in-place work, so such an attempt publishes its withdrawal first.

A `PreparationAttempt` is D8's one coherent job, derived from one generation.
The run-state layer defines the generic attempt, which a workflow without
training also runs. Its request names:

- the requested routes and views;
- every required participant, including frozen ones that still need
  movement, casting, wrapping or compilation;
- the permitted mutation;
- what each participating owner contributes.

Training's preparation coordination contributes the unit definitions to
realize (D20) and every inseparable backend group the attempt overlaps,
complete.

Its `PreparationResult` keeps its parts apart by owner: route rebinding
proposals and typed views, both for the authority; each contributing owner's
part; and the source revisions, constraints, guarantees, facts and structured
failures. In a training run the contributed parts are prepared units for
Trainer optimization and backend coordination state, which gives D8's five
parts. A result publishes
only while its basis is current. An older optimistic result can never restore
guarantees that a destructive attempt withdrew.

In-place work first withdraws the guarantees it affects: the participant's
published routes and views and the leases on it (D8). Before a participant's
first route or view is published, and while no lease on it is out, there is
nothing to withdraw, so in-place preparation then needs no withdrawal step,
such as setting trainability from unit membership or turning on gradient
checkpointing. The authority checks that none exist when the attempt
publishes.

#### Projections

Consumers never receive the authority, a section or a generation. Each kind
of consumer receives its own projection type, pinned to one generation or to
exact dependencies:

| Consumer | What its projection holds |
| --- | --- |
| Execution | The leases that the coordinator hands out at boundaries, for call sites wired before the hot path (D16) |
| Preparation and Trainer optimization | The bindings, routes, target structure and backend groups that preparation and unit resolution need |
| Persistence | For each product, the artifact views and semantic state that the product covers (D11) |
| Capabilities | The accepted state that their requests are declared over, read through protected access (G4) |
| Observability and metadata | Accepted facts and history, without live objects (G4.5). Live structural resolution reads a revision-pinned inspection view under a scoped lease and keeps no live object |

No method returns a participant by its address. Addresses only locate
declarations during fulfillment and transitions. Downstream code sees the
accepted strategy's consequences, never the authoring object or a general
query over run state, so it has nothing to reinterpret.

#### The authority's part of a cut

The authority's cut state holds the run identity, the accepted strategy's
content identity, its obligation revision and the current stage. It also
holds every participant and relationship reference with its lifecycle and
revisions, each participant's named routes, lineage, and each binding's
contents at the cut. A snapshot read captures those contents; a participant
whose state never changed may record the source it re-materializes from
instead. Restoration re-materializes bindings into new objects under the same
references, then prepares and publishes as usual. Missing facts leave
restoration incomplete, and it never becomes a new run
(`run-participant-state`, G4.4).

Restoration first checks that the cut may still continue. Once a governed
change after the cut is established to have retired a participant the cut
holds live, the cut cannot make it live again: a new session does not
override the retirement, a successor at the same address does not stand in
for it, and that continuation is reported unavailable, though a later
eligible cut may be used (G4.4, "Earlier capture versus later restore
eligibility"). The authority reads the run's durable record of what was
published after the cut; where that record is incomplete and eligibility
cannot be established, it reports the uncertainty and never assumes that
nothing happened.

#### Identities across restoration

A restored run may continue from a cut the run had already passed, so its
new history diverges from one that may already exist, partly or wholly
unknown after a crash. Every identity is sorted by its lifetime and what it
is used for, not by its name:

- **Content-derived** identities, such as the strategy's and obligations'
  revisions, code evidence and the digests of participants' state, are the
  same for the same content and cannot collide.
- **Allocated identities that survive restoration and are compared** for
  equality, freshness or provenance carry the continuation they were issued
  in: references, numeric versions, binding and relationship revisions,
  units' versions, stream item ordinals, and request and claim identities.
  A continuation names its parent and the point it diverged at, so repeated
  restorations form a tree. Two identities issued in the same continuation,
  or both at or before a divergence on the current ancestry, compare as
  before; one issued in an abandoned continuation after the divergence is
  incomparable with the current history, and admission gives it its explicit
  disposition under every policy, `bounded_lag` as well as `exact_current`,
  however close its ordinal. A run never restored has one continuation, and
  its identities compare exactly as they do now.
- **Process-local** identities, such as generation numbers, section
  revisions used as dependencies, preparation attempts and their bases,
  route revisions and admission state, are renewed with the execution
  session and never compared across sessions; nothing durable may record
  one.

That no reference is ever reused after a crash needs either a durable
high-water mark of the serials issued or the continuation in each minted
reference; section 24 chooses with the cut protocol. Until then no
reference is minted after a run's seed, so none can be reused.

#### Checking the run-state rules

| Settled rule | Where the types enforce it |
| --- | --- |
| One authority, with no competing canonical copies (`run-participant-state`) | Only the authority writes its section; everyone else holds read-only projections |
| Address and incarnation differ, and roles never establish identity (D6) | The authority mints `ParticipantRef`; addresses only locate declarations; references carry no role |
| Materialization, replacement, preparation, wrapping and compilation keep the reference (D6) | They change a `Binding` or a `Route` under the same `Participant`; only a successor declared after retirement mints a reference |
| Retired references are never revived or reassigned (D6) | Minting is monotonic; retirement is a lifecycle state kept in history |
| One binding per participant/route pair, views apart from routes and no fake routes (D6) | One `Binding` per participant, one prepared callable per `Route`, `View` as a separate type, and optional routes |
| Participant, optimization and relationship lifecycles stay independent (D6) | Lifecycle on `Participant`, trainability on units (D20) and operational state on `Relationship` |
| Transitions are revision-checked and atomic (`run-participant-state`) | `Transition` carries expected revisions; the authority publishes the whole prospective section or nothing |
| Freshness is conservative by default (D6) | `Dependencies` defaults to the whole source section |
| Consumers get scoped projections instead of lookup (D6) | One projection type per consumer, and no lookup by address |
| Initial and later changes share one enforcement direction (D7) | Both are transitions judged against the same `Obligations` |
| Evidence is typed, not a fact dictionary or a Boolean (D7) | Evidence kinds declared beside their evaluators |
| Deferred state is declared-but-unbound, never `None` (D7) | The `declared` lifecycle state |
| Preparation is one attempt with separated results (D8) | `PreparationAttempt`, and `PreparationResult`'s parts kept apart by owner, five in a training run |
| Fallible work precedes an unobservable publication (D8) | Owners build sections before the swap; `Publication` only swaps |
| Destructive work withdraws guarantees first, and older candidates cannot restore them (D8) | The withdrawal transition, and results bound to their attempt's basis |
| Inseparable groups are prepared whole and evicted together (D8) | Training's contribution to a preparation request covers every overlapped group; retiring a member withdraws the whole group |
| Exact restoration keeps identities, and missing facts leave it incomplete (`run-participant-state`) | The authority's cut state; restoration re-materializes under the same references |
| A retired incarnation never becomes live again (D6, G4.4) | Restoration checks the run's durable record after the cut, refuses a cut whose live participants were retired since, and reports eligibility it cannot establish |
| No identity is reused, across restorations too (D6, D19) | Allocated identities that survive restoration carry their continuation, compared by ancestry |
| One identity per state (D6) | The device adapter's storage identity in materialization evidence; the authority sorts reachable storage into own, reached through a declared relationship, or an undeclared alias, refuses aliases and overlapping own storage, and names the declared ways to share state |
| An access covers what acts inside the route it uses, and results record what they read (D16) | The authority grants a lease with the prepared route's coverage at its versions; the runtime protects all of it as one admission and records the versions as provenance; verification checks conflicts against the declared bound |
| A run makes only the changes its strategy declares (D17) | While a run executes, the authority publishes only what the arrangement declares (declared transitions and refresh rules), and only through the runtime's `transition` path |

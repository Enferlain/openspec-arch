# Maintenance and code evidence

Freshness ([freshness](freshness.md)) says what needs another look. Maintenance turns that into work in Beads, keeps each bead tied to the finding it came from, and prepares review packages so an agent can look for problems no fingerprint shows. Code evidence adds what a code index knows about the code around a change, always as candidates.

Detecting is read-only everywhere. Only `openspec-arch maintain --apply` writes beads, `review --bead` writes one bead's metadata, and `maintain --report` records proposals.

## Findings to beads

```sh
openspec-arch maintain            # dry run: the beads it would create or update
openspec-arch maintain --apply    # write them through bd (Claude Code asks first, with the adapter)
```

A dry run on a project where `runstate.publication`'s governing text changed after `runstate.restoration` was reviewed against it, and a closed bead cites it:

```text
Findings (2):
  create    review:runstate.restoration->runstate.publication
            Review runstate.restoration against runstate.publication  [review; P2 task]
  create    impact:runstate.publication
            Triage impact of runstate.publication  [triage; P3 task]

Dry run: nothing changed (bead data read live). To write these beads: openspec-arch maintain --apply
```

Each kind of finding has one action:

| Finding | Becomes |
|---|---|
| `broken` | A required reference that doesn't resolve: a P1 repair bead. Open beads citing the consumer are made to depend on it |
| `conflict` | An unresolved governing conflict (a review recorded as `escalated`): a P1 bead, which open beads citing the consumer depend on |
| `review` | A direct suspect dependency: a P2 review bead (`openspec-arch review <consumer>`) |
| `triage` | A changed principle: one P2 triage bead per principle revision, listing its consumers. Once the triage is recorded, only the consumers it names become `review` findings |
| `impact` | Indirect impact, and closed beads whose cited governing text changed: a P3 triage bead per changed dependency. Nothing is reopened or made suspect |
| `outdated` | An outdated explanation, reported from a package: a P3 backlog bead |
| `violation` | Code, tests or beads breaking governing text, reported from a package: a P2 corrective bug |
| `opportunity` | A structural improvement, reported from a package: a P4 optional bead |
| `contradiction` | Two sections that can't both hold, reported from a package: a P3 proposal bead that blocks nothing |

**One bead per finding.** A bead created from a finding carries its identity in bead metadata, so running `maintain --apply` again updates that bead instead of creating another:

| Metadata key | Holds |
|---|---|
| `openspec_arch.finding` | The finding's identity, such as `review:runstate.restoration->runstate.publication` |
| `openspec_arch.revision` | Its revision: changes when the finding's substance does (the dependency changed again) |
| `openspec_arch.reviewed` | For `review --bead`: what the bead was reconciled against (below) |

The keys use `openspec_arch`, not `openspec-arch`, because bd accepts only letters, digits, `_`, `.` and `/` in a key. A finding whose open bead has the same revision is `unchanged`. A new revision updates the bead (`update`): only the text between the `<!-- openspec-arch: generated … -->` markers in its description and the revision change, so notes added around them and an edited title are kept. A closed bead is never reopened: if only a closed bead has the finding at the same revision, it's listed as `closed`, and a new revision gets a new bead. A blocking finding (`broken`, `conflict`) is the exception: closing its bead doesn't make the problem go away, so while it holds, a successor bead is created (`succeeds <closed bead>`) and the work it blocks depends on that. An open maintenance bead whose finding no longer holds is listed under "Open maintenance beads whose finding no longer holds"; maintenance doesn't close it. When a finding blocks work, the dry run says which beads `would` be made to depend on its bead (`made`, after `--apply`).

Maintenance beads cite the sections they're about, so they show up among a section's citing beads (in `impact` and packages), but never as work a finding blocks or as closed-bead impact. `--apply` reports each bd write that failed (`Failed: …`) and exits 1; the rest are still written. `--json` gives the plan (and, applied, what was written). `--apply` holds the project lock from reading the beads to the last write, so two runs at once can't each create a bead for the same finding, and each update re-reads the bead just before writing it.

Maintenance needs bd (`maintain` refuses without it, exit 1) and covers accepted architecture; a change's own obligations are its archive check's. `--apply`, `--package` and `--report` can't be combined.

## Bead baselines

A bead cites architecture (`Implements §runstate.publication.`). If that governing text changes after the bead was written, the bead may be out of date. For each reference a bead cites, its **baseline** is:

- what `openspec-arch review --bead <id>` last recorded in `openspec_arch.reviewed`, if anything;
- otherwise the reference's governing text at the last commit before the bead's `created_at`.

`created_at` never changes, and only `review --bead` writes `openspec_arch.reviewed`, so status changes, notes and other updates never move a baseline. A reference with nothing to compare with (bd gives no creation time, no commit precedes it, or it wasn't in that commit, like text written after the bead) has no baseline: `context --bead` says so (`bead x-12 has no baseline for '…'`) and maintenance doesn't count it as changed. `context --bead` reports each reference that differs from its baseline, with the diff command:

```text
  bead-baseline      'runstate.publication' changed since bead x-12 was written: its governing text changed since the bead was created → git diff 4a29b969b946 -- openspec/architecture/runstate.md; then openspec-arch review --bead x-12
```

To reconcile a bead with what it cites:

```sh
openspec-arch review --bead x-12
openspec-arch review --bead x-12 --expect <token>
```

The first shows each cited reference against its baseline, with its current governing text and a token. After checking the bead against that text (and updating it if needed), the second records every cited reference at its current fingerprint (entries for references it no longer cites are kept), so the bead is current until that text changes again. If anything it cites changed in between, the token no longer matches and recording is refused. Recording is also refused while the bead cites something that doesn't resolve, since the bead can't be reconciled with text that isn't there; and when bd can't be read, or the bead doesn't exist (`context --bead` refuses a bead bd doesn't have too).

**When work finishes**, record `review --bead` against the text the work implemented before closing the bead. That becomes its baseline, so a later change to that text shows up as impact. Without it, the text from before the bead was created stays the baseline, and a bead that implemented a change to the text it cites will show up as impact once closed. Nothing resets a baseline automatically.

**In a change.** With `--change <c>`, `context --bead` and `review --bead` resolve the bead's citations and fingerprint the governing text in the change's view: its proposed overlays and spec deltas. A review recorded that way notes the change; since fingerprints are of content, it stays current once exactly that text is accepted. A closed bead whose cited text changed stays closed and appears in an `impact` finding.

## Review packages

Some problems need reading: two sections that contradict each other, an explanation that no longer matches, code that breaks a rule. openspec-arch runs no model; it prepares a package for the agent you already use:

```sh
openspec-arch maintain --package runstate                 # an accepted ID and everything below it
openspec-arch maintain --package runstate --budget 8000   # within a smaller budget
```

The package holds the governing content of the area and what it depends on (from the context engine), the diffs of suspect relationships in either direction, related documents, cited requirements, citing code, tests and beads, and instructions for reporting. It stays within the context budget (`budgets.context`, or `--budget`) and ends with what it omitted and how to fetch it. If even the parts that can't be left out (the instructions and the governing text) exceed a small budget, it says `Over budget` and isn't marked complete (`complete` in `--json`).

The agent reports findings as JSON or YAML, in a file or on stdin:

```json
{"package": "runstate", "findings": [
  {"type": "contradiction", "ids": ["runstate.publication", "runstate.restoration"], "summary": "Restoration assumes two generations; publication keeps one.", "evidence": "runstate.md:14 and :21"}
]}
```

```sh
openspec-arch maintain --report findings.json
```

Each finding is recorded as a proposal in `openspec/.arch/findings/<key>.yaml` (the same finding reported again is recorded once; `-` reads the report from stdin). Every ID must resolve in accepted architecture or the specs, or nothing is recorded. To dismiss a proposal, set `status: dismissed` in its file, or delete it. A proposal changes no architecture document, acceptance or review record, so no section's authority changes and nothing is blocked. The next `maintain` lists it as a bead by the table above.

## Code evidence

`impact --diff` ends with what a code-evidence provider found about the diff: changed symbols, their callers, documents mentioning them, and affected tests. All of it is labelled as candidates, kept apart from declared citations, and never creates a governing dependency, a review obligation or acceptance state.

```yaml
evidence:
  provider: auto        # auto (default) | codebase-memory | none
```

`auto` and `codebase-memory` both use Codebase Memory when its CLI is found (it's the only provider so far); `none` turns discovered evidence off. `impact --diff --json` carries the same under `evidence`.

Without a provider, everything native works as before and the output says so:

```text
Discovered code evidence: unavailable (the codebase-memory CLI is not installed); declared impact above is complete.
```

A provider answers five questions: consumers of a code location, related symbols, changed symbols for a diff, affected tests, and its own coverage and freshness. `impact --diff` shows all but related symbols. A question it can't answer is reported as `not checked (<why>)`, never as an empty list, and an answer it cut short (Codebase Memory truncates at an output budget) is marked `partial`. A stale, partial or unknown index is reported, with its scope where the provider gives one, and openspec-arch never asks the provider to reindex. The whole step has 30 seconds; what's still open then is `not checked`.

### Codebase Memory

The included provider uses the Codebase Memory CLI (`codebase-memory-mcp cli <tool> --format json`, or `codebase-memory`; `OPENSPEC_ARCH_CODEBASE_MEMORY` names another executable). It finds the index whose root covers the project and reports the provider's version:

| Question | Codebase Memory tool |
|---|---|
| Coverage and freshness | `list_projects` (an index for the project?), `index_status`: not `ready` is `unknown`; partly parsed files make it `partial`; indexed before the last commit or a modified file makes it `stale` |
| Changed symbols | `detect_changes` seeds. It compares with its own base (the upstream branch, including uncommitted changes), and the output names that base when it isn't `--since` |
| Callers | `detect_changes` impacted symbols |
| Documents | `query_graph`: sections that `MENTIONS` a changed symbol or file |
| Related symbols | `query_graph`: `SEMANTICALLY_RELATED`, `SIMILAR_TO`, `FILE_CHANGES_WITH` |
| Affected tests | `detect_changes --scope tests` (experimental there): `not checked` without coverage data |

Output captured on a fixture project with an uncommitted change to `swap()`:

```text
Discovered code evidence from codebase-memory 0.12.1-fork.1 (candidates, not declared relationships; nothing here becomes suspect):
  index: fresh (project openspec-arch-fixture-cbm): indexed at 2026-12-04T06:24:38Z
  changed symbols (1) (compared with the provider's own base, master, not HEAD; callers and affected tests use it too):
    openspec-arch-fixture-cbm.src.run.swap  src/run.py:1
  candidate callers (1):
    openspec-arch-fixture-cbm.src.run.publish  src/run.py
  candidate documents (2):
    Swap  docs/notes.md:3 mentions src/run.py
    Swap  docs/notes.md:3 mentions openspec-arch-fixture-cbm.src.run.swap
  affected tests: not checked (codebase-memory has no test coverage data for this project (its test impact is experimental))
```

**Verified** against codebase-memory-mcp 0.12.1-fork.1 on 2026-12-04: the fixture project was indexed, `impact --diff` ran through the provider, and the tool outputs were captured into `tests/fixtures/codebase-memory/`, which the tests replay. `OPENSPEC_ARCH_LIVE_CODEBASE_MEMORY=1 pnpm test` runs the same check against the installed version (it indexes a temporary project and deletes the index afterwards).

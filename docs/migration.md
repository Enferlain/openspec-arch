# Migration

A project that already has design text (a long `design.md` with numbered decisions, code that cites them as `(D19)`, Beads memories that restate rules) can bring it into persistent architecture area by area. Migration never treats imported prose as accepted, and never loses a historical reference: old identifiers keep resolving, to candidates, until you rewrite each citation you confirm.

The walk-through below is the sd-scripts trainer rework: decisions D6, D7, D8 and D19 of `openspec/changes/rework-model-strategy-trainer/design.md`, and the `library/runstate` code citing them. Its examples are checked against that material (`tests/fixtures/sd-scripts-runstate/`) by `tests/docs/migration.test.ts`.

## 1. Inventory

```sh
openspec-arch migrate inventory openspec/changes/rework-model-strategy-trainer/design.md
```

reports, without changing anything:

- every heading of the source (ATX `#` and setext headings, outside front matter and fenced code), with its size in lines and estimated tokens;
- its historical identifiers, and every place each is cited in Markdown, code, tests and beads (read live; "not checked" without bd);
- what the architecture doesn't account for yet (**unmapped**);
- Beads memories that cite or mention what the source or the architecture holds, as candidates to move into architecture, and how many others there are.

**Identifiers.** A heading's text starting with up to four capitals and a number, then `.`, `:`, `)` or a space, declares an identifier: `D19. Run state`, `ADR-7: Queues`, `R3 Limits`. For another scheme, `--identifier '<regex>'` is matched against the heading text (without the `#`s), and its first capturing group is the identifier. A citation is the identifier as a whole word (`D190` and `XD19` aren't `D19`), case-sensitive; a range such as `D6–D9`, `D6-D9` or `D6 to D9` cites every identifier it spans. The same identifier declared in several sources is flagged: its citations can't say which one they mean.

**Accounted for.** A heading is accounted for by:

- a `legacy` entry for its identifier: a candidate mapping for that heading only, since it says where the content should be, not that all of it got there;
- imported baselines whose lines include its whole section, nested headings and all (blank lines don't count). A section only some of whose lines were imported is listed as unmapped, with how much (`partly: 4 of its 6 non-blank lines imported as …`). An import of the whole file (`--from` without lines) covers every heading in it. Lines recorded at a commit after which the source changed may not be the same text any more, so they're listed for checking (`imported … from c6367d9, but … changed since`) instead of counting;
- an architecture section or document with the same title (ignoring the identifier and case), as a weak match marked `check it holds this content`.

Each heading is checked on its own: a mapped heading doesn't account for the headings nested in it. Source coverage establishes provenance, not semantic equivalence: review the extracted architecture against the original text to make sure no governing guarantee was lost or changed by accident.

For the walk-through, before any extraction:

```text
  D19  D19. Run state types  openspec/changes/rework-model-strategy-trainer/design.md:178  385 lines ~7322 tokens  unmapped
    cited 39 times (code 31, markdown 2, test 6):
```

All 21 headings start out unmapped. The inventory is the checklist: migration is done when nothing governing is left on it. Citations are searched in the configured `sources` and `tests` and every Markdown file, or, with none configured in `openspec/arch.yaml`, every file Git tracks (except `ids.yaml`). Files that couldn't be searched (binary, larger than 4 MB, unreadable, or symbolic links) are listed under `Not searched for citations`, so the report says what it can't vouch for. `--json` gives the whole report; the command exits 1 when a named source doesn't exist.

## 2. Extract an area

Write the governing content of an area as an architecture document. Keep the rules (`What holds`) short and checkable; the source stays where it is, as history.

Reconcile superseded and contradictory historical decisions before extracting: a later decision may have replaced or narrowed an earlier one. Extract the guarantees agreed now, not every historical decision as if it were still authoritative; otherwise contradictory rules move into the architecture faithfully instead of being resolved.

```markdown
---
id: runstate
---
# Run state

The run's owners and the generations they publish together.

## What holds

- One run authority owns participant and relationship state; its records change only through it.

## Publication
<!-- id: runstate.publication -->

### What holds

- Each owner builds and checks its section of the next generation off to the side, and one `Publication` installs every section by swapping the current generation.
- The swap does no fallible work and calls no observers.

## Identities across restoration
<!-- id: runstate.restoration -->

### What holds

- An allocated identity that survives restoration and is compared carries the continuation it was issued in.
- A process-local identity is renewed with the execution session and never compared across sessions; nothing durable records one.
```

Extracted text has no acceptance record, so `openspec-arch status` reports `runstate` and its sections as unaccepted until the maintainer accepts them (step 4). `validate`, and so the pre-commit hook, reports unaccepted governing text as an error: accept the extraction before committing it.

## 3. Record the crosswalk

Map each historical identifier to the IDs that now hold its content, in `openspec/architecture/ids.yaml`. One identifier can map to several IDs, and an ID can take several identifiers:

```yaml
legacy:
  D19: [runstate, runstate.publication, runstate.restoration]
```

Old citations then resolve to candidates. `openspec-arch impact runstate.publication` lists each citation of `D19` as a legacy reference, naming the other candidates; nothing is rewritten.

```sh
openspec-arch impact runstate.publication
```

## 4. Accept the baseline

The maintainer accepts the extracted area at a terminal, recording where it came from:

```sh
openspec-arch accept --import runstate --from openspec/changes/rework-model-strategy-trainer/design.md:178-562
```

Naming an area also imports what it contains (by the document tree) that was never accepted. A baseline is only for text never accepted: naming a unit with an acceptance record is refused, and an edited section inside the area is left for ordinary acceptance. Each acceptance record holds `method: imported-baseline` and `provenance` with the `source` file, the `lines` (`:<line>` for one line; omit them for the whole file) and the `commit` (HEAD). The source must be committed and unmodified, so that commit holds the text. `--decision <reference>` adds decision references (also kept as `provenance.decisions`); without it, the decision reads `none recorded (imported baseline)`, since missing decision evidence doesn't prevent a baseline. `--import` follows the same rules as `accept`: an interactive terminal, the plan shown (ending with where the text came from), a confirmation. It takes no `--change`.

The inventory now accounts for the imported lines.

## 5. Rewrite legacy citations

```sh
openspec-arch migrate rewrite-legacy D19 --write-mapping legacy-rewrites.yaml
```

writes one entry per citation of `D19`, none confirmed (with a single candidate, `to` is filled in, still with `apply: false`):

```yaml
rewrites:
  - at: library/runstate/__init__.py:2:19
    from: D19
    line: '"""The run state (D19, D21).'
    candidates: [runstate, runstate.publication, runstate.restoration]
    to: null
    apply: false
```

Review it: for each citation you confirm, set `to` (one of the candidates, or another declared ID) and `apply: true`. Then

```sh
openspec-arch migrate rewrite-legacy --mapping legacy-rewrites.yaml
```

replaces exactly the confirmed citations with `§<to>` (here `(§runstate, D21)`), in one transaction (`to` may be written with or without `§`; entries without `apply: true` are ignored). A confirmed entry is skipped and reported, and the command exits 1, when its citation moved or its line no longer reads as reviewed, when `to` isn't a declared ID, or when it names anything `rewrite-legacy` wouldn't propose; if a file changed while it ran, nothing is written.

At a terminal, `openspec-arch migrate rewrite-legacy D19` asks about each citation instead (a candidate's number, `s` to skip, `q` to stop). Without a terminal, `--write-mapping` or `--mapping`, it only lists the proposals. Nothing is rewritten without confirmation, even with a single candidate.

Only citations that can be rewritten are proposed: in files outside `openspec/` (the legacy design stays as history, and architecture documents change only through acceptance), not a heading declaring an identifier, and not part of a range like `D6–D9`. Citations in beads are listed by `impact` and the inventory but not rewritten; edit those beads with bd. `--json` works here too.

## 6. Memories

The inventory lists Beads memories that cite a historical identifier or a `§id`, or mention a dotted architecture ID without `§` (`runstate.restoration`) or the title of one of the source's headings (of two words or more, ignoring case: "identities across restoration"). Each comes with the IDs it's a candidate for: what the identifier, ID or heading maps to, or `(unmapped D8)` / `(unmapped <file>:<line>)` when nothing does yet. A memory that restates a rule in its own words isn't found that way, so the inventory counts the memories that matched nothing; read those too (`bd memories`). Move the rule a memory restates into the architecture document, and shrink the memory to its incident and a citation (`Two writers corrupted run 41; see §runstate.`). openspec-arch never edits memories itself.

## 7. Repeat

Area by area: inventory, extract, crosswalk, accept, rewrite. `openspec-arch validate` keeps checking citations throughout, and `migrate inventory` shows what's left.

Migration is complete when:

- every unmapped and weakly mapped (`check it holds this content`) heading has been reviewed: extracted, or deliberately left as history;
- superseded and contradictory historical decisions have been reconciled;
- the memories that matched nothing have been checked for governing rules;
- the sources listed under `Not searched for citations` have been considered;
- the extracted governing content has been accepted.

Legacy citations don't all need rewriting for migration to be complete: they keep resolving to their candidates through `ids.yaml`.

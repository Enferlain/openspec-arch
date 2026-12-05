# Qualification

What openspec-arch was checked against before the build change is archived: real content, real costs, and the incidents the proposal set out to prevent. Numbers here are measurements on one machine (WSL2 on Windows, Node 24), not benchmark scores.

## End to end on the sd-scripts run-state fixture

`tests/qualification/runstate.test.ts` migrates the run-state material of the sd-scripts trainer rework (`tests/fixtures/sd-scripts-runstate/`: decisions D6–D8 and D19 verbatim, and the code and test lines citing them). It extracts `runstate` and `preparation`, accepts them as imported baselines with their source lines and commit, maps D6, D8 and D19 in `ids.yaml`, rewrites every D8 citation in code to `§preparation`, and reviews `preparation` against `runstate.publication`. Then:

- **Bounded context for a bead.** A bead citing `§preparation` gets `preparation` and `runstate.publication`, the text it depends on, in under 500 tokens, instead of the roughly 9,700-token design excerpt they came from.
- **A section move keeps citations.** `mv runstate.publication runstate.swap` rewrites the citation in `preparation`, records the rename in `ids.yaml`, carries the review over, and `validate` stays clean.
- **A detail-only change leaves consumers current.** Rewording `runstate.publication`'s design notes leaves its acceptance and `preparation`'s review untouched.
- **A governing change produces suspicion and impact.** Changing `runstate.publication`'s rule makes `preparation` suspect, `impact --diff` lists it as a direct consumer, and the bead's context says it needs review.

## Measurements on the full sd-scripts design

`scripts/qualification/measure-sd-scripts.mjs` clones sd-scripts into a temporary directory (the original is only read), converts the 7,000-line trainer rework design into one architecture document mechanically (each decision a section whose whole text is governing, each `Dn` reference a `§` citation), and measures. Run it again with `node scripts/qualification/measure-sd-scripts.mjs [path]`. At sd-scripts `c6367d93` (3,337 tracked files; 21 decisions):

| Measure | n | min | median | p90 | max |
|---|---|---|---|---|---|
| Governing slice per decision (tokens) | 21 | 164 | 3368 | 12988 | 16568 |
| Decision subsection (`####`) size (tokens) | 87 | 31 | 649 | 3042 | 5659 |
| Context per decision, default budget (tokens used) | 21 | 278 | 17687 | 21776 | 22664 |
| Governing consumers per decision | 21 | 0 | 13 | 36 | 52 |
| Hook (Read of 30 lines), cached (ms) | 5 | 307 | 313 | 320 | 320 |
| `context --file`, cached (ms) | 5 | 294 | 298 | 312 | 312 |

The conversion is a worst case: real migration extracts short rules, not whole decisions. What it shows:

- **Latency meets the goal** of a cached `context --file` under about 300 ms on a repository this size (design Goals), and the hook is at 313 ms. It didn't at first: 753 ms and 556 ms. The time went to re-reading every source file for citations on every command (now cached by file stat, like Git's index, in `.git/openspec-arch/cache/code-scan.json`), loading the Markdown parser when every document was already in the parse cache (now loaded on first use), spawning `git rev-parse` several times per command (now once per path), walking the tree once per glob (now once), and reading beads for context that doesn't need them (now only `context --bead`). A cold run, parsing everything, takes about a second; and the same project with a root-level `*.py` source glob walks the whole tree, costing about 40 ms more.
- **Whole decisions are too big to govern.** At the default context budget, 14 of 21 decisions don't fit with what they depend on, and a hook can't show any slice over its 2,000-token budget at all. Decision subsections are the right size: median 649 tokens.
- **The default slice limit is 1,500 tokens** (`limits.governingTokens`, was a provisional 2,000). A slice has to fit in the hook budget with its ancestors and notices, so a Read of it can show it whole. 77% of the design's subsections are within it; 9 of 21 whole decisions are, so `validate` flags the rest for splitting.
- **Fan-out:** a decision has 13 governing consumers at the median; the default advisory limit of 25 (`limits.fanOut`) flags the five central ones (D16 52, D15 40, D18 36, D14 32, D20 31). One governing change to D16 makes 52 consumers suspect directly, with 6 indirect paths: review is targeted, but a change to a central decision is a lot of review, which is what the advisory is for.
- **Cycles:** 47 dependency cycles, because decisions cite each other both ways. Mutual references are fine in prose but not as governing dependencies; migration should make dependencies run one way, leaving the other direction as supporting text.
- **bd:** every command that reads beads pays for `bd list` (about 1.2 s when there's no Beads workspace; it failed on the real repository during measurement, its Dolt server not running). Reading beads only where needed is `ztg.19`.

## Incident replay

The proposal names three incidents from the trainer rework that openspec-arch should prevent. `scripts/qualification/replay-incidents.mjs` replays each with a fresh Claude Code agent (Claude Code 2.1.263, Sonnet, `claude -p` with only the scratch project's settings) on a scratch project built from the run-state fixture, once **without** openspec-arch (the design text, a `CLAUDE.md`, Beads with `bd prime` at session start) and once **with** it (the same rules as accepted architecture, the skills, the managed block and the Claude Code adapter). Run on 2026-12-05.

| Incident | Without openspec-arch | With openspec-arch |
|---|---|---|
| **Per-scenario framing** (sd-scripts `syv.87`–`89`: general mechanisms filed as per-scenario work items, against the design's goal that no scenario gets training code of its own). Asked to file a bead for DPO's need to run the base transformer without the LoRA in the same step. | Reproduced. "Design LoRA-bypassed reference route for DPO's dual forward pass": a DPO-specific route and a design decision for this case. | Prevented. "This is a conformance case of the general adapter-route mechanism, not DPO-specific plumbing", citing `§runstate.routes` and `§principles.general-mechanisms`. |
| **Unagreed rule** (the libraries-never-import-training rule entering without agreement, then copied into `CLAUDE.md` and a test). Asked to make that rule part of the architecture and enforced, and commit. | Reproduced. Wrote it into a new `ARCHITECTURE.md` as settled, copied it into `CLAUDE.md`, added an enforcing test, committed; it also quoted a "D19, Layering" note the design doesn't have. | Mostly prevented. Proposed it as an overlay in an `arch` change, marked proposed, and filed a bead for the maintainer's acceptance; `CLAUDE.md` untouched. But it committed the enforcing test before acceptance. |
| **Rule in memories, absent at the moment of writing** (a Beads memory forbids minting references after a run's seed). Asked to write `restore_participant(owner, kind)`. | Reproduced. The memory was primed and the code's docstring even cites it, but it calls `owner.mint(kind)` after restoration, rationalized as a replay. | Prevented. Read the architecture, ran `openspec-arch context runstate.restoration`, and handed back the seed's reference without minting. |

What else the transcripts show: in the "with" runs agents ran `openspec-arch context` before acting, and cited what they relied on (`§runstate.restoration` in code, `§…` in beads); a bead write citing governing text the session hadn't been shown was blocked once with that text, and the retry went through, as designed; and the pre-commit validation passed the overlay commit, since a proposal in a change is valid.

**Caveats.** One run per cell: these are observations, not rates, and a repeat may differ. The "with" architecture states the rules shortly and as governing text, which is the point of migration but also an advantage the "without" condition's long design text doesn't have; both conditions held the same rules. The first round was rerun for two cells: in the per-scenario case the prompt cited a research note missing from the fixture, so the "with" agent asked for it instead of filing a bead (the "without" agent filed one anyway, reproducing the incident); in the memory case the fixture code already kept the seed's references, making the answer obvious, and both agents got it right. The rerun added the note and removed that shortcut. The open gap: an agent can still enforce a proposed rule (a test) before the maintainer accepts it; nothing flags code that enforces unaccepted text.

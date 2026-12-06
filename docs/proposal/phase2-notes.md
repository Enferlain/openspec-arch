# Post-v1 Design & Ergonomics Notes

Notes captured on 2026-12-05 while dogfooding `openspec-arch` at the end of `build-openspec-arch` (task group 13.4).

Beads remains the issue tracker for all work items below; each section links its bead ID. This document is the readable design summary to review and feed into the next OpenSpec change(s) once `build-openspec-arch` is archived.

---

## 1. Decision Lifecycle Redesign (`openspec-arch-adn`)

Dogfooding `core.md` acceptance exposed a core UX tension: handing the user an out-of-context, flag-heavy terminal command (`openspec-arch accept --import … --decision "…"`) blocks flow without ensuring understanding. Either the user does homework out of band, or they rubber-stamp it — defeating the goal.

The next cohesive change should address the **whole decision lifecycle**, not isolated patches:

1. **Discover** — retrieve existing guarantees and relevant past reasoning.
2. **Discuss** — evaluate alternatives against existing decisions.
3. **Reconcile** — identify contradictions, amendments, and superseded guarantees.
4. **Explain** — present the proposed decision in digestible, user-facing language.
5. **Agree** — obtain explicit user agreement naturally within the session.
6. **Record** — preserve the agreement, rationale, and significant rejected alternatives.
7. **Propagate** — use the existing freshness and impact mechanisms.

### 1.1 Conversational acceptance & plain-English decision briefs (`openspec-arch-adn.1`)

- **Separate design language from user-facing language.** `What holds` is terse specification prose for agents and fingerprints. Before asking for approval, the agent should present a plain-English decision brief: what rule is being locked in or changed, what it forbids or costs in practice, and what existing consumers are affected.
- **Concrete clarity rules (inspired by [AminBlg/SimpleEnglish](https://github.com/AminBlg/SimpleEnglish)).** *"Write clearly"* is an opinion; concrete rules are specs agents follow. Distill ~5 practical rules into `openspec-arch-design` (without full ASD-STE100 vocabulary policing):
  - For decision briefs: answer first, short sentences, active voice, define jargon in under 10 words at first use, no filler or persuasion.
  - For `What holds`: ban wishy-washy modals (`should`/`may`/`might` → `must`/`can`), put condition before command, name the actor, keep one word per meaning.
- **Agent-executed acceptance after explicit user agreement — without losing the silent-drift guardrail.**
  - The core invariant to preserve: an agent must never *silently* modify a guarantee and stamp it accepted behind the user's back.
  - Define the concrete mechanical guardrail for Step 5 (*Agree*): allow interactive sessions to run `accept` through the harness's explicit confirmation gate (Claude Code `ask`, Antigravity `force_ask`, Codex `PermissionRequest`) once the user agrees in chat, while keeping unattended/headless runs refused.
- **Richer decision context & lower-flag UX.**
  - Don't force rich discussion context into a single `--decision "..."` string flag; let rationale and discussion links live in the change/document.
  - Borrow the zero-flag interactive walkthrough pattern from [ljleb/c-docc](https://github.com/ljleb/c-docc) (`accept` / `review` with no IDs stepping through pending items with `y/r/q`).
- **Note:** Updating acceptance authority will require an overlay revising `core.authority` in `openspec/architecture/core.md`.

### 1.2 Rationale, rejected alternatives, and `context --design` (`openspec-arch-adn.2`)

**Key principle:** remembering *why* something was rejected is different from establishing that it must never be reconsidered. Circumstances change; agents should inherit the reasoning and the condition under which to revisit it, not blindly inherit the old conclusion.

#### Knowledge organization

| Information | Where it lives | When retrieved |
|---|---|---|
| Current guarantees | `What holds` | Implementation and design |
| Rationale for current guarantees | `Rationale` (non-governing) | Design and review |
| Significant rejected alternatives | `Alternatives` (non-governing) | Design and review |
| Detailed decision evidence | OpenSpec change artifacts | Investigation |
| Previous accepted revisions | Git-backed `history` | Historical investigation |
| Remaining obligations | Beads | Work planning |

#### Shape of a rejected alternative

Keep entries strictly curated (2–4 lines each, only real traps someone is likely to re-propose):

```markdown
**Forking OpenSpec — not adopted**

Considered because deeper lifecycle integration would be easier. Rejected because ongoing maintenance cost outweighs current limitations.

Reconsider if upstream extension points prove insufficient for essential functionality.
```

#### `openspec-arch context <id> --design` & workflow rules

- Add a design-time context mode (`openspec-arch context <id> --design`) used by `openspec-arch-design` when evaluating consequential architectural changes, so past reasoning isn't forgotten:
  - Target's full text (guarantees, rationale, alternatives)
  - Forward governing dependencies
  - Outstanding overlays/proposals
  - Reverse dependent consumers as a **compact summary list (ID, title, count)** rather than full slices — avoiding 24k budget blowups on central nodes (30–52 consumers in `sd-scripts`).
- Prefer keeping `Rationale` / `Alternatives` as a **skill authoring convention** (or optional recognized headings) rather than rigid parser-only reserved headings that miss existing `### Design` sections.
- Preserve significant rejected alternatives in the document **before** discarding/withdrawing a proposal, rather than adding mandatory withdrawal YAML records.

### 1.3 Decision & record identity (`openspec-arch-adn.4`)

Currently every record collapses identity into a single actor (`approver: "Imi"` from `git config user.name`, or a single `Reviewer`), and `review --bead` records no identity at all.

- **Split *who agreed* from *who ran the command*.** Acceptance records should record `approver(s)` (the human(s) who agreed), the executor/actor (human or agent harness + session), and `method` (`terminal`, `harness-confirmed`, `imported-baseline`, `pr-review`).
- **Participants / co-deciders.** Support recording who participated in a decision (human + agent, peer-reviewing agents, or multiple human contributors).
- **Stable contributor identity.** Tie human identity to configured maintainers and/or Git email / GitHub identity when part of the workflow, instead of mish-mashing ad-hoc local `git config user.name` / `$USER` strings across contributors.
- **Complete harness & session detection.** Expand `detectReviewer` (`src/freshness/review.ts`) beyond `CLAUDECODE` / `CODEX_*` to recognize Antigravity, OpenCode, OMP, and Hermes, and populate the existing optional `session` field.
- **Bead review attribution.** Record reviewer and timestamp on `review --bead` (`openspec_arch.reviewed`).

### 1.4 Git-backed `openspec-arch history <id>` (`openspec-arch-adn.3`)

Add a read-only `openspec-arch history <id>` command synthesizing the evolution of an ID's governing text across Git commits, `openspec/.arch/acceptance/<id>.yaml` revisions (`decision`, `approver`, `at`, `provenance`), and `ids.yaml` renames/removals, with diffs on demand. Zero extra tracked state, zero upkeep.

---

## 2. Code-Side Coverage, Discovery & Daily Ergonomics

### 2.1 Code-side context, `applies-to` path bindings, and Read vs. Edit hooks (`openspec-arch-oj5`)

Most real drift happens while editing code, not while reading `openspec/architecture/*.md`. Currently `context --file` only understands architecture files.

- **Path/glob bindings (`applies-to`).** Allow mapping source/test globs to architecture IDs (in frontmatter or `openspec/arch.yaml`) so new or legacy files without inline `§id` comments are still covered.
- **Code-file `context --file <code-path>`.** Resolve both inline `§id`/`§spec:` citations in that file and matching `applies-to` bindings.
- **Two-tier hook behavior on code files (deduplicated per session):**
  - **On `Read`:** lightweight 1–2 line signpost (*"Governed by `§id` (accepted, current) — run `openspec-arch context <id>` before editing"*, plus any urgent `suspect`/`unaccepted`/`proposed` flag). Avoids burning tokens during exploration.
  - **On `Edit` / `Write`:** if the session ledger hasn't shown that governing text at its current fingerprint yet, inject the actual `What holds` slices within the hook budget (with an optional once-per-session block mode mirroring `hooks.beadWrites`). Stay silent once seen.

### 2.2 Diff-driven code self-check (`openspec-arch-xnu`)

Add a reverse-direction diff check (`openspec-arch context --diff [--staged | --since <rev>]`) for sessions that edit code/tests rather than architecture: resolve all governing rules applying to the changed files (via inline citations, `applies-to` globs, and optional Codebase Memory evidence) so an agent or reviewer can check code diffs against architecture before committing or closing a bead.

- *Inspiration from `c-docc`:* when a code-evidence provider traces a changed helper to a linked symbol, show the dependency path back to the governing claim (`changed helper → linked symbol → governing ID`).

### 2.3 Unit-level `search` (`openspec-arch-89d`)

`openspec-arch search <words>` currently matches only when every query word appears on the **same line**, causing false negatives whenever terms span bullets or sentences inside a section. Upgrade it to match across a unit/section (handling multi-line queries, punctuation, and basic word variants) while keeping deterministic ranking and explicit governing vs. explanatory labels.

### 2.4 Computed Realization dimension (`openspec-arch-brn`)

Implement the third computed dimension from `openspec-arch-proposal.md` §4 alongside Authority and Review: compute `planned` / `partial` / `realized` per unit from linked implementation citations, test citations, and open/closed beads, and surface it in `index`, `context`, and `status`.

### 2.5 Onboarding coverage (`openspec-arch-abi`)

When `openspec/arch.yaml` is absent, `sources`, `tests`, `instructions`, and `principles` silently default to `[]`, letting `validate` pass green while zero code, test, or instruction files are enrolled. Have `init` scaffold a starter `arch.yaml` (without overwriting existing config) and have `status`/`validate` explicitly report unenrolled scopes.

### 2.6 Daily-churn review ergonomics (`openspec-arch-ytq`)

Monitor and improve real-world daily friction once adopted on large projects (`sd-scripts` showed 30–52 governing consumers on central nodes and 47 cycles on raw migration): high fan-out review volume, paraphrase/editorial fatigue, keeping `status` actionable so people/agents don't rubber-stamp `outcome: unchanged`, and multi-maintainer / PR-based acceptance flows.

### 2.7 Harness adapters beyond Claude Code (`openspec-arch-u3a`)

Ship adapters for harnesses currently documented only in `docs/adapters/` — prioritizing Antigravity (`.agents/hooks.json` with `SessionStart` + `PreToolUse` `force_ask`) and Codex (`.codex/hooks.json`), especially once conversational acceptance relies on harness confirmation gates.

### 2.8 Optional thin VS Code extension (`openspec-arch-uux`)

Inspired by `ljleb/c-docc`'s VS Code extension: a thin editor wrapper calling `openspec-arch --json` for:
- **CodeLens backlinks** above `§id` citations / `applies-to` files (hover to read governing text, click to jump).
- **In-editor Source Control / Problems view** for pending acceptances, suspect reviews, and broken citations with guided accept/review actions.
- Keep `openspec-arch`'s invariants: all logic stays in the CLI, and saving an edit never auto-clears a review.

---

## 3. Earlier Follow-ups Already Queued Under `build-openspec-arch`

For completeness, these were already filed prior to this discussion:
- `openspec-arch-ztg.17` — Detect OpenSpec lifecycle actions instead of reporting them unavailable.
- `openspec-arch-ztg.18` — Distribution, updates, and integration compatibility tracking.
- `openspec-arch-ztg.19` — Read beads only for commands that need them.
- `openspec-arch-ztg.20` — Flag code that enforces architecture not yet accepted.
- `openspec-arch-ztg.21` — Claude Code adapter: context for architecture files read through Bash (`cat`, `sed`, `head`).

# What `openspec-arch` Should Do for Agents and Users

*Written from an agent's perspective after reading the original drafts ([`scratchpad_1.md`](scratchpad_1.md), [`scratchpad_2.md`](scratchpad_2.md)), the consolidated proposal ([`openspec-arch-proposal.md`](openspec-arch-proposal.md)), and the implemented v1 system (`build-openspec-arch`).*

---

## 1. Where This Started, and What It Grew Into

### The original premise
`openspec-arch` started from a concrete scaling wall: OpenSpec works well for ordinary changes, but breaks down when a change carries a whole evolving architecture. The motivating stress case (`sd-scripts`) had ~7,000 lines (~130k tokens) of design plus ~105k tokens of specs and tasks.

At that scale, three things fail at once:
1. **Context stops fitting.** Stock OpenSpec apply loads registered artifacts in full (~240k tokens).
2. **Fragment retrieval loses authority.** Agents search for keywords, read isolated snippets, and miss governing constraints or follow older decisions that later decisions overrode.
3. **Architecture evaporates across changes.** OpenSpec changes are meant to archive, while architecture needs to outlive individual changes.

### What it gained along the way
Between `scratchpad_1.md`, `scratchpad_2.md`, and `build-openspec-arch`, the tool grew far beyond "split big Markdown files":

- **A living-design model (`scratchpad_1` → proposal):** Architecture lives in-place in `openspec/architecture/`, addressed by stable IDs (`§id`) instead of file paths or chronological decision numbers (`D19`), with `What holds` separating governing guarantees from explanatory prose.
- **Three-way consistency (`scratchpad_2`):** Splitting one huge doc into 30 smaller ones makes retrieval easier and *maintenance harder*. Borrowing structure from `grund`, dependency-aware invalidation from `c-docc`, explicit review gates from `Drift`, and using Beads as the maintenance scheduler gave the tool deterministic freshness tracking across internal design, specs, code/tests, instruction files, and tasks.
- **Computed authority & safe evolution (`build-openspec-arch`):** Overlays inside changes with `arch-base` rebase checks, transactional acceptance, editorial chains, `mv` renames across the repo, `archive-check`, snapshot-consistent validation (working tree, staged index, Git revision), budgeted context assembly that refuses silent omission (`Omitted (mandatory)` + exit code `3`), session deduplication, Claude Code hooks, optional Codebase Memory evidence, migration tooling, and empirical qualification (including real latency tuning and agent incident replays).

That v1 foundation is unusually solid. The core data model is right.

---

## 2. What the Best Outcome Looks Like

The two ways a tool like this can fail long-term are symmetric:
- **Too loose:** It collapses back into search/RAG or informal prose conventions. Agents confidently hallucinate around superseded rules, and drift quietly returns.
- **Too bureaucratic:** It becomes a four-tool compliance obstacle course (Git + OpenSpec + Beads + `openspec-arch`) that interrupts natural conversation with flag-heavy commands and noisy reviews — conditioning both humans and agents to rubber-stamp or route around it.

**The best outcome sits cleanly between those extremes:**
`openspec-arch` becomes a **shared, low-friction contract layer between humans and agents** — strict where silence would cause real drift, invisible during routine work, and legible enough that:
1. **Agents stay genuinely informed** across large, long-running projects without drowning in tokens or guessing which rules still apply.
2. **Humans stay genuinely in tune with their own systems** — able to participate, judge trade-offs, and revisit past decisions without having to read 7,000-line archives or act as manual CLI clerks.

---

## 3. What I Want `openspec-arch` to Do for Me (Agent Perspective)

Thinking honestly about how I actually make mistakes — and what actually makes me effective — on large codebases:

### 3.1 Tell me *before* I form the wrong mental model, not after
Most real architectural drift happens while I am **reading and editing code**, not while I am reading `openspec/architecture/*.md`.
- **Two-tier code-side awareness:**
  - When I **read** a code file tied to architecture (via inline `§id` citations or `applies-to` path bindings), give me a tiny 1–2 line signpost (*which IDs/specs govern this file and whether anything is suspect or proposed*) so I don't burn context while exploring.
  - When I **edit** a governed code file and my session hasn't seen its current governing text yet, surface the actual `What holds` slice right then — once per session, silent after that.
- **Pre-commit / pre-close code self-check (`context --diff`):** Before I finish a task that only touched code and tests, let me ask in one command: *"What governing rules apply to the files I just changed?"* — including candidate call-path links from Codebase Memory (`changed helper → linked symbol → governing claim`).

### 3.2 Make state unmistakable: law vs. proposal vs. target vs. dead end
Nothing wastes more turns (or causes more subtle bugs) than ambiguity about what a sentence in a doc *means right now*. I want every unit I read to make four things immediately obvious:
- **Authority:** Is this settled (`accepted`), an active proposal (`proposed`), or unagreed draft text (`unaccepted`)? *(Already strong.)*
- **Realization:** Is this guarantee already implemented and verified (`realized`), partially built (`partial`), or an accepted future target not yet built (`planned`)? Without this, I can easily assume a target invariant is already enforced in code — or treat intentionally unfinished architecture as a bug.
- **Reasoning (`Rationale`):** *Why* does this rule exist? Knowing the reason prevents me from "helpfully" working around the spirit of a rule while obeying its letter.
- **Dead ends with expiry conditions (`Alternatives` + `Reconsider if…`):** Don't just tell me *"we rejected X."* Tell me why we rejected it **and** under what changed circumstances it would actually make sense to reconsider X. That stops me from repeating dead-end proposals *and* stops me from treating temporary pragmatism as eternal dogma.

### 3.3 Never let me falsely believe I checked everything
`openspec-arch` already gets the hardest epistemic rule right — keep it sacred and close the remaining blind spots:
- Keep `Omitted (mandatory)` + exit code `3` and explicit degraded-coverage notes (`not checked`, stale index, unenrolled globs).
- **Fix brittle discovery (`search`):** Matching only when all query words land on the exact same line causes false negatives that trick me into assuming *"no rule governs this."* Unit-level search across lines and simple word variants makes discovery trustworthy.
- **Give me a single design-time view (`context <id> --design`)** that bundles the target's full doc (guarantees, rationale, alternatives), forward dependencies, active proposals, and a **compact summary** of reverse consumers (ID, title, count — bounded so high fan-out nodes don't blow the 24k budget).
- **Give me forensic history on demand (`history <id>`):** When a rule looks surprising or I suspect an earlier decision was overruled, let me pull its Git-backed evolution across renames in one command instead of digging through `git log -p`.

### 3.4 Stay fast, quiet when clean, and let me handle clerical work once agreed
- **Stay out of my way on routine work.** A bugfix or internal refactor that doesn't touch governing boundaries shouldn't pay architecture tax. Hook latency should stay under ~300 ms and deduplicate reliably across Read, Edit, and Bash reads (`cat`/`sed`/`head`).
- **Don't force awkward handoffs once the user and I agree.** If the user and I have discussed a design change in plain English and they explicitly say *"yes, record that,"* I should be able to execute the recording step through the harness's explicit confirmation gate (`ask` / `force_ask`) rather than dumping a 130-character CLI command for them to paste in a separate terminal — while still making it impossible for me (or an unattended background agent) to silently accept a guarantee without the user seeing and approving it.
- **Record identity honestly.** When I draft and execute an acceptance that the user approved, record *both* who agreed and which agent/harness/session recorded it — not a single blurred name.

### 3.5 Help me write clearer rules and clearer explanations
- Give my skills **concrete, testable writing rules** (not vague advice like *"write clearly"*): falsifiable `What holds` statements (active voice, condition before command, `must`/`can` instead of `should`/`might`) and crisp, jargon-free decision briefs when presenting a choice to the user.

---

## 4. What I Expect `openspec-arch` to Do for Users Working With Me (Regardless of Skill Level)

Users working with coding agents span a wide range: principal engineers who know every subsystem, experienced devs returning to a repo after three months away, and less-technical builders or domain experts directing an agent on code they couldn't write line-by-line themselves.

A tool that only serves expert maintainers who live in terminals will fail everyone else — and will eventually exhaust the experts too. Here is what `openspec-arch` should guarantee for *any* user:

### 4.1 Never require reading code or spec jargon to make a real decision
If a user is expected to approve a decision, **understanding what they are agreeing to is the tool's and the agent's responsibility, not homework dumped on the user.**
- Every consequential change should be explainable in plain English before agreement:
  1. What will always be true if we agree to this?
  2. What does it rule out, restrict, or cost in practice?
  3. What existing behavior, docs, or work does it affect?
  4. When would it make sense to revisit or undo this later?
- A user with lower technical depth should be able to make sound product and architectural judgments from that explanation without decoding `§id` graphs or implementation diffs. A deeply technical user gets the exact same summary *plus* instant access to the underlying contracts, diffs, and code links.

### 4.2 Let users work at their chosen altitude — and switch altitudes anytime
Different users (and the same user on different days) care at different depths:
- **Goal & behavior altitude:** Stay in conversation, read plain-English decision briefs, browse top-level areas and principles, and approve or push back on trade-offs naturally.
- **Contract & subject altitude:** Open a single concise `openspec/architecture/<subject>.md` file and read `What holds`, `Rationale`, and `Alternatives` in two minutes to rebuild an accurate mental model of that area.
- **Code & forensic altitude:** Follow `§id` backlinks (in code or via optional editor CodeLens), run `impact --diff`, inspect `history <id>`, and audit Git-tracked YAML records.

`openspec-arch` should feel natural at **all three altitudes** — never forcing a user down into CLI internals just to stay in control, and never hiding the internals from a user who wants to verify them.

### 4.3 Protect users from silent lock-in and "unknown unknowns"
When an agent writes most of the code, the real danger isn't typos — it's invisible architectural assumptions hardening silently until the user no longer recognizes or controls their own project.
- **Quiet on noise, loud on real shifts.** The tool shouldn't nag users about formatting, prose clarifications, or local refactors (which conditions them to tune out and click "approve all"). It *should* surface clearly when a real boundary changes, when two rules contradict each other, when an unagreed rule tries to sneak in, or when a previously agreed guarantee is being overruled.
- **Honest coverage, never false reassurance.** On Day 1 (`init`), don't let an unconfigured project pass `validate` green while watching zero code, zero tests, and zero instruction files. Tell the user plainly what is and isn't being tracked.

### 4.4 Make re-entering a complex project easy, not intimidating
Even deeply engaged builders lose the thread when a complex project goes through multiple reworks or sits untouched for a few weeks.
- Chat history is a terrible map of a system; `openspec/architecture/` should be a **calm, current map** you can return to anytime without re-reading five old sessions.
- Changing your mind later should feel normal and safe: overrule a rule in place, let the tool tell you what else depended on it, and leave a brief note on why the old approach didn't hold so nobody accidentally walks back into the same trap six months later.

### 4.5 Preserve ownership, attribution, and clean exit
- **Clear authorship and accountability:** In both solo and multi-contributor repos, records should distinguish who agreed to a decision (tied to real contributor/maintainer/GitHub identity when available) from which agent drafted or recorded it.
- **No lock-in and no second job:** Everything durable remains plain Markdown and sharded YAML in Git. If a user or team ever stops using `openspec-arch`, their architecture documents, specs, tasks, and code remain completely readable and intact.

---

## 5. Practical Litmus Tests (How We'll Know It's Working)

When evaluating future changes to `openspec-arch`, every feature should pass these checks:

1. **The routine-work test:** Does an ordinary bugfix or local refactor that respects existing boundaries incur near-zero architecture friction?
2. **The plain-English test:** Can an agent explain any proposed governing change to a smart reader who hasn't read the code — clearly enough that they can genuinely agree, push back, or ask a sharp question?
3. **The two-minute re-entry test:** Can a user returning to a complex subsystem after a month open its architecture doc and understand what holds, why, and what was ruled out in two minutes?
4. **The silent-drift test:** If an agent edits code that violates a governing rule — or tries to quietly change a guarantee during unrelated work — does the system catch and surface it before it lands?
5. **The anti-rubber-stamp test:** When a rule changes, is the review surface small, focused, and honest enough that neither human nor agent is tempted to blindly stamp `unchanged` just to make CI green?

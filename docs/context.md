# Context

Agents work from what they read. openspec-arch gives them the governing text their work depends on, within a budget, and says explicitly what mandatory text it left out. Nothing here changes authority: being found, or ranked first, never makes text governing.

## Finding your way

```sh
openspec-arch prime
```

orients a session: the top-level areas, the principles' governing text, the active change, the most important open obligations (unaccepted text, triage, escalated and suspect reviews, overlays needing a rebase), editorial entries not yet seen, and the commands for more. It stays within its budget and never prints all architecture.

```sh
openspec-arch index
openspec-arch index runstate
```

lists the top-level areas; given an ID, that ID and its direct children only, never their descendants. Each line has the title, location, size estimate, authority and review status.

```sh
openspec-arch search single swap
```

finds the IDs whose text has every word on one line, with the matched location, whether the match is in governing or explanatory text, and the ID's authority.

## Context

```sh
openspec-arch context runstate.publication
```

gives, in this order:
1. **notices**: unaccepted text, open reviews, triage, overlays needing a rebase, and other changes proposing to revise what is shown;
2. the **target's** governing text;
3. the **principles'** governing text;
4. its **ancestors'** governing text, closest first;
5. the governing text of its **governing dependencies**, closest first (cited `§spec:` requirements included);
6. with `--full`, the target's complete text;
7. **supporting references**, listed by ID and size only.

Ties break by ID, each ID appears once, and dependency cycles are reported, not followed. The same repository, arguments and budget always give byte-identical output. Each piece of text comes with its ID, location, authority and fingerprint.

Other targets:

| Option | Context for |
|---|---|
| `<id>…`, `--ids <id>,<id>` | Those IDs (or `spec:` references) |
| `--change <c>` (alone) | The IDs the change's overlays declare, and those its open tasks cite |
| `--bead <id>` | What the bead's description cites (beads are read live), with a notice for each reference changed since the bead's baseline (see [maintenance](maintenance.md#bead-baselines)) |
| `--spec <capability>` | The capability's requirements, and the architecture citing them |
| `--file <path> --lines <from>:<to>` | The sections a read covered: their governing text and their ancestors' |
| `--search-output <file\|->` | The IDs hit by `grep -n`-style output (`path:line:` prefixes, and `path-line-` context lines) |

Levels: `--index` (navigation only), `--contract` (the default) and `--full`.

### In a change

```sh
openspec-arch context runstate.publication --change rework-swap
```

resolves in the change's view: its overlays replace the documents they cover, labelled `proposed`, and each one names the accepted text it replaces by ID and fingerprint. The change's open tasks that cite what is shown are listed, and requirements its spec deltas add or modify are labelled `proposed spec`. Without `--change`, context is accepted architecture only, with a notice naming any change that proposes to revise what is shown.

## Budgets

Budgets are estimated tokens (characters ÷ 4), set in `openspec/arch.yaml`:

```yaml
budgets:
  context: 24000   # context
  hook: 2000       # each --file or --search-output call
  prime: 3000
```

`--budget <tokens>` overrides the budget for one call.

- **Notices first.** Notices take at most a fifth of the budget. Beyond that they collapse to counts by type, with the command that lists them all (`--notices`), and are never dropped.
- **Whole slices.** Governing text is added slice by slice in the order above, and never cut within a slice. When the next one doesn't fit, output stops there.
- **Nothing mandatory is silently left out.** What didn't fit is listed under `Omitted (mandatory)`, each with its size, why it is required, and the command that fetches it. The exit code is 3, and JSON output has `"complete": false`. Fetch the rest before relying on the context, or pass `--allow-incomplete` to acknowledge it (exit code 0, the list is still printed).
- **Retrieval always progresses.** The first ID you ask for explicitly is always returned whole, marked `over budget` if it alone exceeds the budget, so each fetch command returns at least what it names.

Exit codes: 0 complete, 1 a requested ID doesn't resolve, 2 a usage error, 3 incomplete.

## Reads and searches

When an agent reads part of an architecture file, its harness's hook (or the agent) asks:

```sh
openspec-arch context --file openspec/architecture/runstate.md --lines 29:31 --session s1
```

and gets the governing text of the sections the range covers, and of their ancestors, within the hook budget. A file anywhere under `openspec/changes/<c>/` resolves in change `<c>`'s view. Reading an accepted document that the active change replaces gives the change's version of its IDs, and names any the change removes.

For a search, the hook passes the search output:

```sh
grep -rn swap openspec/architecture > hits.txt
openspec-arch context --search-output hits.txt --session s1
```

which lists every ID hit, gives the governing text of the first ones that fit, and counts the rest. Match lines (`path:line:`) and context lines (`path-line-`, from `-C`) both count. Hits inside one change's files make that change the active one.

### Sessions

With `--session <id>` (or `OPENSPEC_ARCH_SESSION`), reads and searches leave out governing text the session was already shown at the same fingerprint, and say so; changed text is shown again. The ledger lives in the Git directory, outside tracked files, and ledgers unused for 7 days are removed. Updates to one session's ledger are serialized, so concurrent hook calls and `use` never overwrite each other. After the agent's context is compacted, it has forgotten what it saw:

```sh
openspec-arch session s1 --compacted
```

makes everything show again. A session can also select its change:

```sh
openspec-arch use rework-swap --session s1
openspec-arch use --clear --session s1
```

Context calls with that session then resolve in the change's view unless given another `--change`. The active change is, in order: `--change`; a file inside the change (or search hits all inside it); the session's selection; otherwise none, with notices of the changes proposing revisions.

# Validation

`openspec-arch validate` checks the project's architecture, references and specs, and reports findings. It exits 1 when there's at least one error, 0 otherwise, and 2 for a usage error. It never changes a file, except with `--fix`.

## What is checked

| Check | Errors | Warnings and advisories |
|---|---|---|
| `config` | Malformed `openspec/arch.yaml` | Unknown keys; `blocking` entries that aren't finding types and `principles` entries that aren't declared IDs |
| `identities` | Missing, invalid or duplicate IDs | ID prefix doesn't match the parent; an area `index.md` without an ID |
| `governing-structure` | Malformed ID comments; an identified section, a second `What holds` or an ID inside a `What holds` | Empty or repeated `What holds`; an ignored `status:` |
| `registry` | Malformed `ids.yaml`; rename cycles; a declared ID that `ids.yaml` renames or removes | |
| `references` | Citations of unknown or removed IDs; unresolved spec references; a requirement the citing change removes | Citations of renamed IDs; redundant `requires`; spec references pending in an active change. Advisory: `requires` the text never cites |
| `spec-deltas` | Deltas that can't apply (e.g. MODIFIED under an old name, RENAMED onto an existing requirement); duplicate requirement names; slug collisions | An ADDED requirement whose synchronized version differs (`delta-out-of-sync`); a reference several changes provide differently (`ambiguous-spec-reference`) |
| `sizes` | | Governing text over `limits.governingTokens`. Advisory: IDs with more governing consumers than `limits.fanOut` |
| `acceptance` | Governing text in `openspec/architecture/` that isn't accepted (`unaccepted-governing`); an accepted ID removed without acceptance (`unaccepted-removal`); malformed or misplaced acceptance records | Overlays needing a rebase or recording no base; acceptances under an unsupported normalizer. Advisory: acceptance records no ID uses |
| `generated-blocks` | A generated block naming IDs that don't resolve, or with damaged markers | A generated block whose content differs from the current architecture (see [OpenSpec integration](openspec.md#generated-instruction-blocks)) |
| `freshness` | Malformed or misplaced review records | Suspect and escalated reviews, reviews under an unsupported normalizer, principles awaiting triage, dependency cycles. Advisory: deferred reviews, consumers never reviewed, review entries that match no relationship, triage records that no longer apply |

`blocking` in `openspec/arch.yaml` lists finding types to report as errors instead, so a team can make, say, `suspect-relationship` fail the commit gate. See [freshness](freshness.md).

A report lists the checks it actually ran in `checks`, so a passing report never implies a check that didn't run.

Anything that couldn't be read is an `unreadable` error: its content wasn't checked, so it's treated neither as absent nor as valid. While any architecture or spec file is unreadable, a citation that doesn't resolve is reported as `unverifiable-reference` (a warning), not as unresolved, since the unreadable file may declare it. Symbolic links are not followed, and are reported.

## Snapshots

| Option | Checks | Use |
|---|---|---|
| (none) | The working tree, including untracked files | While editing |
| `--staged` | The Git index: what a commit would record | The pre-commit hook |
| `--ci <revision>` | A commit, ignoring untracked and unstaged files | CI |

Architecture, specs, change deltas, archived deltas and `arch.yaml` are all read from the same snapshot. Beads are the exception. They live outside Git, so they're read live from `bd`, and every finding that depends on them has `"basis": "live"`. `--no-beads` skips reading them; the report then says they weren't checked.

## Scopes

The whole project is always checked; a scope only filters what is reported:

- `--area <id>`: findings in the area's documents (the unit and everything below it, accepted and proposed), plus findings about its IDs from elsewhere, such as a citation into the area that no longer resolves.
- `--since <revision>`: what the change introduced. The base revision is validated too, and every finding it doesn't have is reported, wherever it is: a changed `ids.yaml` or spec that breaks a citation in an untouched file counts. So do all findings in the changed files, and findings about IDs those files declare now or declared before. Old problems in untouched files are not reported.

A revision that starts with `-` has to be written with `=`: `--since=-x`.

## Fixing renamed citations

`validate --fix` rewrites citations of IDs renamed in `ids.yaml` to their current IDs, in the working tree only. Each rewrite replaces exactly the bytes of one citation, at the position the scanner found it, so text that only looks like a citation (in a URL, a code span, a code block) is never touched. Every option is checked before anything is written. It changes nothing else:
- text that isn't a citation, such as inline code, is left alone;
- `requires` entries are left alone, because they're declarations, not citations;
- bead descriptions are left alone, because they're live state.

What it didn't fix is listed with the reason. It then validates again and reports what's left.

## Findings

Take this project:

```markdown
---
id: runstate
---
# Run state

## Publication
<!-- id: runstate.publication -->

### What holds

- A single swap installs the next generation.
- Restoration follows §runstate.restore.
```

saved as `openspec/architecture/runstate.md`, with `openspec/config.yaml`. `openspec-arch validate --no-beads` prints two errors: the governing text has never been accepted (see [acceptance](acceptance.md)), and a citation doesn't resolve:

```text
openspec-arch validate: working tree

error    unaccepted-governing  openspec/architecture/runstate.md:9
         the governing text of 'runstate.publication' has never been accepted
         → The maintainer accepts it at a terminal (`openspec-arch accept <id> --decision <source>`). An edit belongs in a change instead (`openspec-arch overlay <id> --change <change>`), or, if its meaning is unchanged, is recorded with `openspec-arch editorial <id> --reason <text>`.
error    unresolved-reference  openspec/architecture/runstate.md:12
         §runstate.restore does not resolve to any declared ID
         → Cite a declared ID, declare it, or record it in ids.yaml.

2 errors, 0 warnings, 0 advisories.
Checked: 1 accepted and 0 proposed architecture documents, 2 IDs, 1 citation, 0 source/test files, 0 spec capabilities, beads not checked (bead reading disabled).
Checks: config, identities, governing-structure, registry, references, spec-deltas, sizes, freshness, acceptance, generated-blocks.
```

and `--json` gives:

```json
{
  "version": 1,
  "snapshot": { "kind": "working-tree" },
  "checks": ["config", "identities", "governing-structure", "registry", "references", "spec-deltas", "sizes", "freshness", "acceptance", "generated-blocks"],
  "scope": { "kind": "all" },
  "findings": [
    {
      "id": "F-71739b8622b6bbdb",
      "type": "unaccepted-governing",
      "severity": "error",
      "message": "the governing text of 'runstate.publication' has never been accepted",
      "ids": ["runstate.publication"],
      "locations": [{ "path": "openspec/architecture/runstate.md", "line": 9 }],
      "revision": "working tree",
      "basis": "snapshot",
      "action": "The maintainer accepts it at a terminal (`openspec-arch accept <id> --decision <source>`). An edit belongs in a change instead (`openspec-arch overlay <id> --change <change>`), or, if its meaning is unchanged, is recorded with `openspec-arch editorial <id> --reason <text>`."
    },
    {
      "id": "F-3b318eabc347500f",
      "type": "unresolved-reference",
      "severity": "error",
      "message": "§runstate.restore does not resolve to any declared ID",
      "ids": ["runstate.restore"],
      "locations": [{ "path": "openspec/architecture/runstate.md", "line": 12 }],
      "revision": "working tree",
      "basis": "snapshot",
      "action": "Cite a declared ID, declare it, or record it in ids.yaml."
    }
  ],
  "counts": { "error": 2, "warning": 0, "advisory": 0 },
  "coverage": {
    "documents": { "accepted": 1, "overlays": 0 },
    "units": 2,
    "citations": 1,
    "sourceFiles": 0,
    "specCapabilities": 0,
    "changesWithSpecDeltas": 0,
    "beads": { "kind": "unavailable", "reason": "bead reading disabled" },
    "unread": [],
    "skipped": []
  }
}
```

- **`id`** is stable: it comes from the finding's type, its file, the IDs involved and its message with line numbers, other numbers and absolute paths removed. Findings whose message describes changing state (freshness findings) use a fixed key instead of the message. Never from the run or its order. Moving the citation to another line keeps the same `id`, so tools can deduplicate findings across runs. Findings of one type about the same IDs in one file are merged, with every location listed.
- **`basis`** is `live` when the finding depends on bead data, which a Git snapshot doesn't contain.
- **`coverage`** says what was looked at. A report with no findings and nothing checked says so in its text: "No architecture documents exist, so nothing about architecture was verified."

## The pre-commit hook

```sh
openspec-arch git-hooks install     # add or update the block
openspec-arch git-hooks status      # installed, outdated or absent
openspec-arch git-hooks uninstall   # remove the block, leave the rest
```

The hook goes into the `pre-commit` file in the directory Git actually runs hooks from, which respects `core.hooksPath` (Beads sets it to `.beads/hooks`). It's a marked block:

```sh
# --- BEGIN OPENSPEC-ARCH . ---
# Managed by openspec-arch: validates the staged snapshot of the OpenSpec project at '.'. Do not remove these markers.
if command -v openspec-arch >/dev/null 2>&1; then
  (case "${GIT_INDEX_FILE:-}" in ''|/*) ;; *) GIT_INDEX_FILE="$PWD/$GIT_INDEX_FILE"; export GIT_INDEX_FILE ;; esac
   cd "$(git rev-parse --show-toplevel)" && openspec-arch validate --staged --no-beads) || exit $?
else
  echo >&2 "openspec-arch: not installed; architecture was not validated"
fi
# --- END OPENSPEC-ARCH . ---
```

- **Other hooks keep running.** Everything outside the markers, including Beads' block, is left as it was, and uninstalling restores the file exactly. The block goes directly after the shebang, so an early `exit` or `exec` later in the hook can't skip it. A hook in another language (Python, Node, …) is refused, with instructions to add the call by hand. Damaged markers (a BEGIN without its END) are refused, never guessed at.
- **It knows which project it's for.** Git runs hooks at the repository's top level; the block names the project's path from there (`.` at the top level) and changes into it, so a project in a subdirectory of its repository is gated, and commits that don't touch it still validate it quickly. Each project in a repository has its own block.
- **It validates what will be committed.** That's the staged snapshot, so an unstaged fix doesn't let a broken commit through. A direct edit of accepted governing text fails it too, since that text is then unaccepted (see [acceptance](acceptance.md)); a proposal in a change's overlay doesn't.
- **It skips beads.** Bead data isn't part of a commit, and reading it takes over a second.
- **It isn't a guarantee.** `git commit --no-verify` skips every hook, so run `validate --ci` in CI as well.

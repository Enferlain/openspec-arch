# OpenSpec integration

openspec-arch works alongside OpenSpec, not instead of it. OpenSpec keeps the change lifecycle and the specs; openspec-arch adds persistent architecture, through an opt-in schema, skills and a short block in the agent instruction files. It doesn't fork OpenSpec or change its spec syntax, and changes that don't use the `arch` schema behave exactly as they do without it.

## Setup

In a Git repository:

```sh
openspec init
openspec-arch init
openspec new change rework-swap --schema arch
```

`openspec init` sets up OpenSpec as usual. `openspec-arch init` then installs:

| What | Where |
|---|---|
| The `arch` schema | `openspec/schemas/arch/` |
| The skills `openspec-arch`, `openspec-arch-design`, `openspec-arch-maintain`, `openspec-arch-apply` | `.agents/skills/`, and `.claude/skills/` when the project has it |
| A managed block pointing agents to `prime` and the skills | `AGENTS.md` and `CLAUDE.md` (created if absent) |

It changes nothing of OpenSpec's: not `openspec/config.yaml`, not OpenSpec's skill folders, and no text outside its own block. Other tools' blocks (Beads', for example) and your own text stay byte-identical. Running it again updates only what is openspec-arch's; run it after upgrading openspec-arch. `openspec update` leaves all of it alone.

To see whether an upgrade left anything stale, without changing it, run `openspec-arch init --check` (add `--adapter claude-code` to include the adapter). It compares each installed part with what this version would write, not version numbers, and exits 1 when any is outdated or missing:

```text
✓ arch schema: up to date
⚠ skills: outdated
✓ managed block: up to date
Run: openspec-arch init
```

`openspec-arch status` reports the same states.

Then `openspec-arch git-hooks install` adds the pre-commit check (see [validation](validation.md)). A project with existing design text brings it in area by area; see [migration](migration.md).

## The `arch` schema

An `arch` change has the artifacts of OpenSpec's `spec-driven` schema plus one:

| Artifact | File | Holds |
|---|---|---|
| proposal | `proposal.md` | Why, what changes, the capabilities and the architecture (`§id`) it touches |
| specs | `specs/**/spec.md` | Requirement deltas, in OpenSpec's format |
| architecture | `architecture.md` | An index of the overlays the change proposes: what each adds, changes or removes, and why |
| design | `design.md` | The decisions, citing the architecture they rely on |
| tasks | `tasks.md` | The checklist; each task cites the IDs and requirements it implements |

The overlays themselves, whole documents under the change's `architecture/` directory, are deliberately not an artifact. `openspec instructions apply` lists only `architecture.md`, so an agent isn't told to read forty overlay documents. It gets the governing text each task needs from `openspec-arch context --change <c>` instead (see [context](context.md)).

## The workflow

1. **Propose.** `openspec new change <c> --schema arch`, then write the proposal. For each piece of architecture that changes, `openspec-arch overlay <id> --change <c>` starts an overlay from the accepted document (see [acceptance](acceptance.md)).
2. **Apply.** The `openspec-arch-apply` skill works task by task, loading each task's context instead of every file, and fetching anything listed as omitted first. Tasks can be applied while the overlays are still proposals.
3. **Accept.** The maintainer reviews the overlays and accepts them at a terminal, at any point before archiving: `openspec-arch accept <id> --change <c> --decision <source>`. Agents never do. A removed ID that something still cites needs a `removed` or `renamed` entry in `openspec/architecture/ids.yaml`, added by the maintainer just before accepting.
4. **Archive.** `openspec-arch archive-check <c>` must pass, then `openspec archive <c>` as usual. It fails while overlays remain, while surviving architecture cites a requirement the change's deltas remove, or while a blocking obligation is open. OpenSpec's own archive workflow doesn't know about it, so the skills and the managed block say to run it.

### The archive check and OpenSpec's lifecycle

The archive check belongs in OpenSpec's archive lifecycle, but no OpenSpec release so far (through 2.2.0) has lifecycle actions such as `change.archive.before`. So it runs from the `openspec-arch-apply` skill and the `arch` schema's apply instructions, and `openspec-arch status` says lifecycle integration is unavailable:

```text
OpenSpec 2.2.0: specs and changes read from their files
  arch schema: up to date
  skills: up to date
  managed block: up to date
  lifecycle integration: unavailable: OpenSpec 2.2.0 has no change.archive.before lifecycle action; …
```

openspec-arch uses the `openspec` CLI only to detect its version. It reads specs, change deltas and archived deltas from their files, in the snapshot being checked, so it works the same when OpenSpec isn't installed.

## Agent guidance

The managed block in `AGENTS.md` and `CLAUDE.md` is short. It tells agents to:
- start with `openspec-arch prime`, retrieve context before planning, implementing or reviewing governed work (with `--change` inside a change), and retrieve anything omitted before proceeding;
- treat accepted architecture as authoritative, and proposed or unaccepted text as not yet agreed;
- propose changes to meaning through overlays, never run `accept`, and use `editorial` only for meaning-preserving edits;
- review affected dependencies explicitly, since editing never resolves a review obligation;
- validate before committing, and run the archive check before archiving an `arch` change.

The skills carry the detail:

| Skill | For |
|---|---|
| `openspec-arch` | Finding and reading architecture: `prime`, `index`, `search`, `context` |
| `openspec-arch-design` | Proposing new or revised architecture as overlays, rebasing, editorial entries |
| `openspec-arch-maintain` | Reviews, principle triage, and what each outcome means |
| `openspec-arch-apply` | Applying an `arch` change task by task, and the archive check |

## Generated instruction blocks

Instruction files restate architecture, and restated text drifts. In a file enrolled under `instructions:` in `openspec/arch.yaml`, a generated block holds the governing text of the IDs it names:

```markdown
<!-- BEGIN OPENSPEC-ARCH GENERATED: principles.single-writer -->
<!-- END OPENSPEC-ARCH GENERATED -->
```

`openspec-arch generate` fills each block from the current architecture, rewriting only blocks whose content differs and nothing outside them. `validate` reports a block that is out of date (`generated-block-outdated`), and one naming an ID that doesn't resolve (an error). `generate --check` only reports. Edit the architecture, never the block.

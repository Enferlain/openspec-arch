# openspec-arch

An extension of [OpenSpec](https://github.com/Fission-AI/OpenSpec) for large,
evolving architecture. It keeps an accepted architecture in
`openspec/architecture/` that outlives individual changes, addresses its parts
by stable IDs, gives agents the governing text their work depends on, and
tracks which documents need review when what they depend on changes.

OpenSpec keeps the change lifecycle and the specs. Beads keeps the work.

## Status

Under construction: task groups 1–6 of 13 are implemented (28 of 69 tasks),
tracked in the OpenSpec change
[`build-openspec-arch`](openspec/changes/build-openspec-arch/). It isn't
published yet.

Working now:

| Command | What it does |
|---|---|
| `openspec-arch validate` | Checks architecture, references, specs and review records, on the working tree, the staged snapshot (`--staged`) or a commit (`--ci`); scoped by `--area` or `--since`; `--fix` rewrites citations of renamed IDs |
| `openspec-arch impact <id>` | Everything that cites an ID or `spec:` reference; `--diff` shows what governing changes since a revision affect |
| `openspec-arch status` | Open review and triage obligations |
| `openspec-arch review <consumer>` | Shows a consumer's governing dependencies, and what changed, and records a review |
| `openspec-arch triage <principle>` | Records which consumers a changed principle affects |
| `openspec-arch git-hooks install` | Adds a pre-commit block that validates the staged snapshot |

Not yet: acceptance of proposed architecture (`accept`, `overlay`, `mv`),
context assembly for agents (`context`), OpenSpec setup (`init`), harness
adapters, maintenance providers and migration.

## Documentation

- [Architecture documents](docs/documents.md): IDs, sections, `What holds`, `ids.yaml`
- [References](docs/references.md): `§` citations, what they mean where, resolution, `impact`
- [Validation](docs/validation.md): checks, snapshots, scopes, findings, the pre-commit hook
- [Freshness](docs/freshness.md): review records, suspicion, triage, `impact --diff`

The design is in the [proposal](docs/proposal/openspec-arch-proposal.md) and
the change's [design](openspec/changes/build-openspec-arch/design.md) and
[specs](openspec/changes/build-openspec-arch/specs/). The two scratchpads
beside the proposal are the earlier drafts it consolidates, written under the
earlier name `openspec-modular`.

## Development

Requires Node 20.19 or later and pnpm.

```sh
pnpm install
pnpm build        # compile to dist/
pnpm test         # build, then run the tests
pnpm typecheck
node dist/cli/index.js --help
```

`pnpm link --global` puts `openspec-arch` on the path. Work is tracked with
[Beads](https://github.com/gastownhall/beads) (`bd ready`).

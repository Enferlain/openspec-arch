# openspec-arch

An extension of [OpenSpec](https://github.com/Fission-AI/OpenSpec) for large,
evolving architecture. It keeps an accepted architecture in
`openspec/architecture/` that outlives individual changes, addresses its parts
by stable IDs, gives agents the governing text their work depends on, and
tracks which documents need review when what they depend on changes.

OpenSpec keeps the change lifecycle and the specs. Beads keeps the work.

## Status

Design stage. Nothing is implemented.

The working proposal is
[docs/proposal/openspec-modular-proposal.md](docs/proposal/openspec-modular-proposal.md).
It was written under the earlier name `openspec-modular`. The two scratchpads
beside it are the earlier drafts it consolidates.

Decided so far:

- The name is `openspec-arch`, and it lives in its own repository.
- The CLI is the whole tool, so every agent harness can use it. Claude Code
  gets the first hook adapter; adapters for Codex, Antigravity, OMP, OpenCode
  and Hermes are documented and built when needed.
- Codebase Memory is an optional source of code evidence, used through its
  CLI and never required.

Next: settle the document grammar, how IDs survive moves and renames,
reference semantics, the review and acceptance records, the context-budget
behavior and the implementation language. Then turn the proposal into this
repository's first OpenSpec change.

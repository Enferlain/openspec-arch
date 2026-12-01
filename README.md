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
[docs/proposal/openspec-arch-proposal.md](docs/proposal/openspec-arch-proposal.md).
The two scratchpads beside it are the earlier drafts it consolidates, written
under the earlier name `openspec-modular`.

Decided so far:

- The name is `openspec-arch`, and it lives in its own repository.
- The CLI is the whole tool, so every agent harness can use it. Claude Code
  gets the first hook adapter; adapters for Codex, Antigravity, OMP, OpenCode
  and Hermes are documented and built when needed.
- Codebase Memory is an optional source of code evidence, used through its
  CLI and never required.
- The document grammar (`§id` citations whose meaning follows from where they
  sit, `What holds` governing parts), identities and their registry, OpenSpec
  requirement references, review and acceptance records, proposed
  architecture as overlays inside changes, context budgets, and the
  language: TypeScript on Node.

Next: turn the proposal into this repository's first OpenSpec change. The
remaining open items are listed in the proposal's section 14.

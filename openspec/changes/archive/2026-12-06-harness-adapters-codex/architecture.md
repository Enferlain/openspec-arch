# Proposed architecture

| Document | Adds | Changes | Removes | Why |
|---|---|---|---|---|
| `principles.md` (new) | `principles`, `principles.friction` | none | none | The friction principle and its defaults, agreed with the user on 2026-12-05 and refined on 2026-12-06, live today only in a Beads memory and bead fields. That is where the incident replay showed rules get missed (a rule in memory, absent at the moment of writing), and an agent-written note has already restated a design the user overruled. As architecture, agents receive it through `prime` and `context`. |

Notes for acceptance:

- `§principles.friction` relies on §core.hooks for the one block adapters make, and changes no accepted text.
- Once accepted, `openspec/arch.yaml` lists `principles` under `principles`, so a later change to it creates one triage obligation instead of making every consumer suspect (tasks.md, group 6).
- It doesn't settle acceptance by conversation: §core.authority still requires an interactive terminal, and changing that belongs to the decision-lifecycle change (beads adn.1, adn.4).
- The project's goal statement is for the user to write in their own words; it isn't part of this overlay.

---
id: principles
---
# Principles

The principles every part of openspec-arch is weighed against.

## Assist, don't impose
<!-- id: principles.friction -->

### What holds

- openspec-arch assists development and never makes the user follow a separate workflow. Agents do the retrieval, bookkeeping, reconciliation and routine reviews; the user takes part in decisions.
- A step that asks something of the user exists only if the user would take it without the tool, or if it prevents something worse than it costs. Checks that agents run without the user, such as tokens, validation and fingerprints, stay wherever they protect something.
- Defaults inform rather than interrupt: reading or editing governed code adds context and doesn't block. A block is used only where it prevents real harm at little cost: the one-time block of a bead write citing governing text the session hasn't been shown (§core.hooks), and the pre-commit block on invalid architecture.
- A conflict between rules, or a rule that looks wrong, goes to the user as a decision. Code that breaks a rule is fixed by the agent.

### Rationale

Friction is any cost the user pays that buys nothing they care about: interruptions, saying again in the tool's terms what was already said, deciding without the context to decide well, bookkeeping, noise and waiting. A tool that adds it gets worked around, and then it protects nothing. The test for a step is whether the user would take it if the tool didn't exist. The aim is not less involvement but cheap involvement: the user should come to know their project better over time, and an informed agent is one of their main ways into the design.

### Alternatives

**Permission prompts as proof of agreement: not adopted.** Considered so that an agent couldn't record a decision without the user's click. Rejected because a prompt interrupts the user to prove what the conversation already shows, and permission modes can skip it anyway; it stays a last resort. Reconsider if agreement recorded from the conversation proves unreliable in practice.

**Blocking edits of governed code until the governing text is shown: not the default.** Considered because agents don't fetch context on their own. Adding the text to the edit delivers it at the same moment without forcing a redo; blocking stays available as a setting. Reconsider if agents are seen ignoring text added after an edit.

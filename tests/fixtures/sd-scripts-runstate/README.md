# sd-scripts run-state fixture

Excerpts of the sd-scripts trainer rework at commit `c6367d93`, used read-only by tests (design D13):

- `openspec/changes/rework-model-strategy-trainer/design.md`: decisions D6, D7, D8 and D19, verbatim, under a short header.
- `library/runstate/**` and `tests/unit/runstate/**`: only the lines citing D6, D7, D8 or D19, one file per original file. They keep the original text but are not runnable.

Tests copy these files into a temporary repository; nothing here is an openspec-arch project by itself.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseMainSpec } from "../../src/integrations/openspec/specs.js";

/**
 * Contract test: the snapshot spec parser must agree with the installed
 * OpenSpec CLI about which requirements a spec has (design D10). Skipped when
 * `openspec` is not installed; CI for this repository installs it.
 */
const openspecVersion = ((): string | undefined => {
  try {
    return execFileSync("openspec", ["--version"], { encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
})();

const SPECS: Record<string, string> = {
  basic: `# basic Specification

## Purpose
A spec with ordinary requirements for the contract test.

## Requirements
### Requirement: Portable export
The system SHALL export data as CSV.

#### Scenario: Export
- **WHEN** the user exports
- **THEN** a CSV is produced

### Requirement: Import ###
The system SHALL import data.

#### Scenario: Import
- **WHEN** x
- **THEN** y
`,
  tricky: `# tricky Specification

## Purpose
Headers in code fences, odd spacing and a trailing section must not confuse parsing.

## Requirements
### Requirement:   Spaced   name
The system SHALL keep interior spacing.

\`\`\`markdown
### Requirement: Inside a fence
#### Scenario: Also fenced
\`\`\`

#### Scenario: Real one
- **WHEN** a
- **THEN** b

~~~
## Requirements
### Requirement: Tilde fenced
~~~

### Requirement: C# interop
The system SHALL keep a hash that is not a closing run.

#### Scenario: Interop
- **WHEN** c
- **THEN** d

## Notes
### Requirement: Outside the requirements section
Not a requirement.
`,
};

const root = mkdtempSync(join(tmpdir(), "openspec-arch-contract-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe.runIf(openspecVersion !== undefined)(`OpenSpec ${openspecVersion ?? "(not installed)"} contract`, () => {
  writeFileSync(join(root, "placeholder"), "");
  mkdirSync(join(root, "openspec"), { recursive: true });
  writeFileSync(join(root, "openspec/config.yaml"), "schema: spec-driven\n");
  for (const [name, text] of Object.entries(SPECS)) {
    const path = join(root, "openspec/specs", name, "spec.md");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }

  it.each(Object.keys(SPECS))("agrees with 'openspec show' on spec '%s'", (name) => {
    const shown = JSON.parse(execFileSync("openspec", ["show", name, "--type", "spec", "--json"], { cwd: root, encoding: "utf8" })) as {
      requirements: { name: string; text: string; scenarios: { name: string }[] }[];
    };
    const ours = [...parseMainSpec(name, `openspec/specs/${name}/spec.md`, SPECS[name]!).capability.requirements.values()];
    expect(ours.map((r) => r.name)).toEqual(shown.requirements.map((r) => r.name));
    for (const [i, req] of shown.requirements.entries()) {
      const block = ours[i]!.block;
      expect(block).toContain(req.text.split("\n")[0]);
      for (const scenario of req.scenarios) expect(block).toContain(`#### Scenario: ${scenario.name}`);
    }
  });
});

import { computeAuthority, serializeAcceptance, acceptancePath } from "../../src/authority/index.js";
import { CURRENT_NORMALIZER } from "../../src/fingerprints/index.js";
import { MemorySource } from "../../src/integrations/git/file-source.js";
import { loadProject } from "../../src/model/project.js";

/**
 * Fixture files plus acceptance records for every governing unit that has
 * none, as if the maintainer had accepted the fixture's architecture. For
 * tests that are not about acceptance.
 */
export async function withAcceptance(files: Record<string, string>, prefix = ""): Promise<Record<string, string>> {
  const inner = Object.fromEntries(Object.entries(files).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]));
  const project = await loadProject("/nonexistent", { source: new MemorySource(inner), beads: false, cache: false });
  const records: Record<string, string> = {};
  for (const u of computeAuthority(project).units.values()) {
    if (u.authority.kind !== "unaccepted" || u.authority.reason !== "no-record" || u.fingerprint === undefined) continue;
    records[`${prefix}${acceptancePath(u.id)}`] = serializeAcceptance({
      id: u.id,
      accepted: { fingerprint: u.fingerprint, normalizer: CURRENT_NORMALIZER, decision: "fixture", approver: "test", method: "imported-baseline", at: "2026-12-01T00:00:00Z" },
      editorial: [],
    });
  }
  return { ...files, ...records };
}

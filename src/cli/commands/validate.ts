import { parseArgs } from "node:util";
import { unitsOf } from "../../documents/index.js";
import { WorkingTreeSource, type FileSource } from "../../integrations/git/file-source.js";
import { changedPaths, IndexSource, resolveCommit, RevisionSource } from "../../integrations/git/git-sources.js";
import { findProjectRoot, loadProject } from "../../model/project.js";
import { fixRenamedCitations } from "../../validation/fix.js";
import { areaScope, renderReport, validateProject, type Scope, type SnapshotLabel, type ValidateOptions } from "../../validation/index.js";
import { ExitCode } from "../exit-codes.js";
import { emit } from "../output.js";
import type { Command } from "../types.js";

const USAGE = "openspec-arch validate [--staged | --ci <revision>] [--area <id> | --since <revision>] [--fix] [--no-beads] [--json]";

/** `openspec-arch validate` (spec: architecture-validation). */
export const validateCommand: Command = {
  name: "validate",
  summary: "Check architecture, references and specs; exit 1 on errors",
  usage: USAGE,
  async run(args, io) {
    let values;
    try {
      ({ values } = parseArgs({
        args,
        allowPositionals: false,
        options: {
          json: { type: "boolean" },
          staged: { type: "boolean" },
          ci: { type: "string" },
          area: { type: "string" },
          since: { type: "string" },
          fix: { type: "boolean" },
          "no-beads": { type: "boolean" },
        },
      }));
    } catch (error) {
      io.stderr.write(`openspec-arch validate: ${error instanceof Error ? error.message : String(error)}\nUsage: ${USAGE}\n`);
      return ExitCode.Usage;
    }
    const usage = (message: string): ExitCode => {
      io.stderr.write(`openspec-arch validate: ${message}\nUsage: ${USAGE}\n`);
      return ExitCode.Usage;
    };
    if (values.staged === true && values.ci !== undefined) return usage("--staged and --ci select different snapshots; use one");
    if (values.area !== undefined && values.since !== undefined) return usage("--area and --since are different scopes; use one");
    if (values.fix === true && (values.staged === true || values.ci !== undefined)) return usage("--fix rewrites the working tree; it cannot be combined with --staged or --ci");

    const root = findProjectRoot(io.cwd);
    if (root === undefined) return usage("no OpenSpec project (openspec/ directory) found here or above");

    let snapshot: SnapshotLabel;
    let source: FileSource;
    if (values.ci !== undefined) {
      const commit = resolveCommit(root, values.ci);
      if (commit === undefined) return usage(`'${values.ci}' is not a commit`);
      snapshot = { kind: "revision", revision: values.ci, commit };
      source = new RevisionSource(root, commit);
    } else if (values.staged === true) {
      snapshot = { kind: "index" };
      source = new IndexSource(root);
    } else {
      snapshot = { kind: "working-tree" };
      source = new WorkingTreeSource(root);
    }

    const beads = values["no-beads"] === true ? { beads: false } : {};
    const load = (from: FileSource = source) => loadProject(root, { source: from, env: io.env, ...beads });
    let project = await load();

    // Check every option before --fix writes anything.
    const since = values.since === undefined ? undefined : resolveCommit(root, values.since);
    if (values.since !== undefined && since === undefined) return usage(`'${values.since}' is not a commit`);
    if (values.area !== undefined && areaScope(project, values.area) === undefined) return usage(`area '${values.area}' is not declared`);

    let fixLines: string[] = [];
    let fixData: unknown;
    if (values.fix === true) {
      const result = fixRenamedCitations(project);
      fixData = result;
      fixLines = [
        ...result.rewrites.map((r) => `fixed    ${r.path}:${r.line}  §${r.from} → §${r.to}`),
        ...result.notFixed.map((n) => `not fixed ${n.path}${n.path.startsWith("bead:") ? "" : `:${n.line}`}  §${n.id}: ${n.reason}`),
      ];
      if (result.rewrites.length > 0) project = await load();
    }

    const options: ValidateOptions = { snapshot };
    if (values.area !== undefined) {
      options.scope = { scope: areaScope(project, values.area)!, description: { kind: "area", area: values.area } };
    } else if (since !== undefined && values.since !== undefined) {
      const files = changedPaths(root, since, snapshot.kind === "revision" ? { kind: "revision", revision: snapshot.commit } : snapshot);
      // What the change introduced: findings the base revision does not have,
      // wherever they are (a changed ids.yaml or spec breaks citations in
      // untouched files), plus everything in the changed files and about
      // the IDs they declare now or declared before.
      const baseSource = new RevisionSource(root, since);
      const base = await load(baseSource);
      const baseline = new Set(validateProject(base, { snapshot: { kind: "revision", revision: values.since, commit: since } }).findings.map((f) => f.id));
      const ids = new Set<string>();
      for (const doc of [...base.architecture.accepted.documents, ...[...base.architecture.overlays.values()].flatMap((set) => set.documents)]) {
        if (files.includes(doc.path)) for (const unit of unitsOf(doc)) ids.add(unit.id);
      }
      for (const unit of project.views.get().set.units.values()) if (files.includes(unit.path)) ids.add(unit.id);
      const scope: Scope = { files: new Set(files), ids, baseline };
      options.scope = { scope, description: { kind: "since", revision: values.since, files } };
    }

    const report = validateProject(project, options);
    const text = [...fixLines, ...(fixLines.length > 0 ? [""] : []), renderReport(report)].join("\n");
    emit(io.stdout, { data: values.fix === true ? { ...report, fix: fixData } : report, text }, values.json === true);
    return report.counts.error > 0 ? ExitCode.Findings : ExitCode.Ok;
  },
};

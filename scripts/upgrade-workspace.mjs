/**
 * DG-26 — `node scripts/upgrade-workspace.mjs [--dry-run] [file-or-folder …]` (default:
 * workspace): dialect 0 → 1, in place, on disk, never on open (upgrade.ts `upgradeText`).
 *
 * `--ref-first [--choices <file.json>]` (1b.9): the reference-first migration, once, over
 * every `*.yaml` under the target (default: workspace), skipping `_trash` — the same walk as a
 * plain upgrade. `ref-first-choices.json` (this folder, committed; the active organization
 * pack's `curation/ref-first-choices.json` adds its own shipped files) names, for each of the
 * shipped workspace files that needed one, the nodes whose catalog choice was not obvious from the
 * written icon alone. `--choices <file.json>` merges on top of it, per file and then per node id,
 * so a project can add its own choices without repeating the shipped ones. `choices` shape:
 * `{ "<workspace-relative path>": { "<node id>": "<catalog name>" | "<ref to write>" | "custom" }
 * }` — a bare catalog name ("aws/rds") and the full ref form ("catalog/aws/rds") both work. A
 * file with no node written `ref:` yet: a node not named in its `choices` falls back to its own
 * written `icon:` as the catalog name to try, so a file with no entry in `choices` at all is
 * still processed. A file with at least one `ref:` node already (`hasCatalogRef`) has been
 * through this once before: unless the merged `choices` names that file, it is left alone
 * untouched (a copy of an already-migrated file keeps whatever custom stand-ins it has); named,
 * only the ids `choices` lists convert — no icon fallback, so a stand-in the file's own author
 * left custom stays that way unless named on purpose. This is why a bare `--ref-first` re-run is
 * a no-op on all seven shipped files: the five `ref-first-choices.json` names convert nothing new
 * (every node it names already has `ref:`), and the other two are already reference-first and
 * unnamed. "custom", or an icon that is not a catalog name, leaves a node exactly as written
 * either way. A `choices` entry naming no node in its file, or no catalog entry, is reported and
 * fails the run unless `--dry-run`. Refuses a file not already at the current dialect (run the
 * plain upgrade first). Never run together with a dialect upgrade.
 *
 * `--kind` (DG-91): the explicit opt-in to dialect v2 — `diagram: "2"` and, when a file writes no
 * kind, `kind: architecture` on the line after `diagram:` (and a v0/v1 schema modeline on line 1
 * now names the v2 schema). Each file is recompiled first; a file whose drawing would change is
 * not written. Without `--kind` a v2 file is reported unchanged, never downgraded. Not combined
 * with `--ref-first`.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { readAll } from "../server/catalog-fs.mjs";
import { loadOrganizationPack } from "../server/organization-pack.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const workspace = join(root, "workspace");
const { module } = await runnerImport(
  fileURLToPath(new URL("../src/server-surface.ts", import.meta.url)),
  { root, configFile: false, logLevel: "error" },
);
const {
  upgradeText,
  refFirstText,
  hasCatalogRef,
  catalogLookupOf,
  ICON_NAMES,
} = module;
const { module: typesModule } = await runnerImport(
  fileURLToPath(new URL("../src/spec/dialect/types.ts", import.meta.url)),
  { root, configFile: false, logLevel: "error" },
);
const { DIALECT_VERSION, KIND_DIALECT_VERSION } = typesModule;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const refFirst = args.includes("--ref-first");
const kind = args.includes("--kind"); // DG-91
if (kind && refFirst) {
  console.log("--kind and --ref-first are separate runs; use one at a time.");
  process.exit(2);
}
const target = kind ? KIND_DIALECT_VERSION : DIALECT_VERSION;
const choicesFlag = args.indexOf("--choices");
const choicesPath = choicesFlag === -1 ? undefined : args[choicesFlag + 1];
// only exclude the value that actually follows a real `--choices` flag;
// with no `--choices` at all, `choicesFlag === -1` must never exclude the argument at index 0.
const targets = args.filter(
  (a, i) =>
    a !== "--dry-run" &&
    a !== "--ref-first" &&
    a !== "--kind" &&
    a !== "--choices" &&
    !(choicesFlag !== -1 && i === choicesFlag + 1),
);
const roots = (targets.length > 0 ? targets : ["workspace"]).map((t) =>
  resolve(root, t),
);

/** `override`'s per-file id choices win over `base`'s; files from either side are kept. */
function mergeChoices(base, override) {
  const out = { ...base };
  for (const [file, patch] of Object.entries(override ?? {})) {
    out[file] = { ...(out[file] ?? {}), ...patch };
  }
  return out;
}

/** The active pack's shipped choices (`pack/<id>/curation/ref-first-choices.json`), if any. */
function packChoices() {
  const file = join(
    loadOrganizationPack({ root }).directory,
    "curation",
    "ref-first-choices.json",
  );
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

const defaultChoices = refFirst
  ? mergeChoices(
      JSON.parse(
        readFileSync(
          fileURLToPath(new URL("./ref-first-choices.json", import.meta.url)),
          "utf8",
        ),
      ),
      packChoices(),
    )
  : null;
const choices = refFirst
  ? mergeChoices(
      defaultChoices,
      choicesPath
        ? JSON.parse(readFileSync(resolve(root, choicesPath), "utf8"))
        : null,
    )
  : null;
const catalog = refFirst
  ? catalogLookupOf((await readAll(ICON_NAMES)).entries)
  : null;

/** Every `*.yaml` file under `dir`, skipping any path with a "_trash" segment. */
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "_trash") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && /\.yaml$/i.test(entry.name)) out.push(full);
  }
  return out;
}

const files = [];
let missingTarget = false;
for (const r of roots) {
  const st = statSync(r, { throwIfNoEntry: false });
  if (!st) {
    console.log(`${relative(workspace, r)}: cannot read (not found)`);
    missingTarget = true;
    continue;
  }
  if (st.isDirectory()) files.push(...walk(r));
  else if (/\.yaml$/i.test(r)) files.push(r);
}
const rels = [...new Set(files.map((f) => relative(workspace, f)))].sort();

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Plain words for `UpgradeResult`/`RefFirstResult`'s internal reason codes; a reason not in
// this list (there is none today) still prints, verbatim, rather than throwing.
const REASON_TEXT = {
  "yaml-error": "the YAML does not parse",
  "not-a-diagram": "this is not a diagram file",
  "unsupported-version": "the dialect version is not one this app reads",
  "no-exact-edit": "a value here could not be edited exactly",
  "drawing-changed": "the migration would have drawn a node differently",
  // DG-91 — `--kind` recompiles too; the same code covers a changed drawing there.
};
const reasonText = (reason) => REASON_TEXT[reason] ?? reason;

let changedCount = 0;
let totalRefs = 0;
let totalDropped = 0;
let anyBadChoices = false;
let failed = missingTarget;
// Every `--ref-first` file is validated before any file is written: a converted file's text
// waits here, and only lands on disk once the whole run comes back clean (never a mix of files
// a fixed-up re-run would have to sort out).
const refFirstWrites = [];
for (const rel of rels) {
  const full = join(workspace, rel);
  let text;
  try {
    text = readFileSync(full, "utf8");
  } catch (err) {
    console.log(`${rel}: cannot read (${err.message})`);
    failed = true;
    continue;
  }
  if (refFirst) {
    // Refuse a file `--ref-first` has not seen the plain upgrade run on yet: adding `ref:`
    // beside `diagram: "0"` would leave a mixed file. A file this reads as unreadable for
    // another reason falls through to `refFirstText`'s own reason below, which names the real
    // cause.
    const versionCheck = upgradeText(text, { authoring: true });
    if (
      versionCheck.from !== null &&
      versionCheck.from !== DIALECT_VERSION &&
      versionCheck.from !== KIND_DIALECT_VERSION // DG-91: v2 is v1 + kind
    ) {
      console.log(
        `${rel}: still dialect ${versionCheck.from}; run the plain upgrade first`,
      );
      failed = true;
      continue;
    }
    const fileChoices = choices[rel] ?? {};
    // A file with at least one `ref:` node already has been through this migration before: it
    // is left alone unless the merged choices name it, so a copy of an already-migrated file
    // (a "start from a template" copy, say) keeps whatever custom stand-ins it has.
    const result = refFirstText(text, catalog, fileChoices, {
      onlyNamed: hasCatalogRef(text),
    });
    // refFirstText reports why an unreadable file could not be read (the same reasons
    // upgradeText does, below), never a quiet "unchanged".
    if (result.reason) {
      console.log(`${rel}: cannot read (${reasonText(result.reason)})`);
      failed = true;
      continue;
    }
    // A `choices` entry that named no node or no catalog item is reported, not silently
    // dropped.
    for (const bad of result.badChoices) {
      console.log(`${rel}: bad choice ${bad}`);
      anyBadChoices = true;
    }
    // Informational: the node stayed custom on purpose, to keep the drawing identical. Never a
    // failure.
    for (const skip of result.skipped) {
      console.log(`${rel}: "${skip.id}" left custom (${skip.reason})`);
    }
    // A pinned key, a key kept for an anchor/alias, or an unspliceable drop is otherwise
    // invisible: say so per node, not just in the file's own summary line below.
    for (const change of result.changes) {
      if (change.pinned) {
        console.log(
          `${rel}: "${change.id}" kept ${change.pinned.join(" and ")} so the drawing stays the same`,
        );
      }
      if (change.kept) {
        console.log(
          `${rel}: "${change.id}" kept ${change.kept.join(" and ")} (set through a YAML anchor or alias)`,
        );
      }
      if (change.reason) {
        console.log(
          `${rel}: "${change.id}": a drop could not be made exactly, left in place`,
        );
      }
    }
    if (!result.changed) {
      console.log(`${rel}: unchanged`);
      continue;
    }
    const refs = result.changes.length;
    const dropped = result.changes.reduce((n, c) => n + c.dropped.length, 0);
    console.log(
      `${rel}: ${plural(refs, "reference")}, ${plural(dropped, "key")} dropped`,
    );
    totalRefs += refs;
    totalDropped += dropped;
    changedCount += 1;
    refFirstWrites.push({ full, text: result.text });
    continue;
  }
  const result = upgradeText(text, { authoring: true, kind });
  // Any reason at all (unreadable, or a version bump that could not be made exactly, DG-26
  // 1a.9) is a failure — never reported as a quiet "unchanged".
  if (result.reason !== undefined) {
    console.log(`${rel}: cannot read (${reasonText(result.reason)})`);
    failed = true;
    continue;
  }
  if (!result.changed) {
    console.log(`${rel}: unchanged (${result.from})`);
    continue;
  }
  console.log(
    `${rel}: ${result.from} → ${target} (lines ${result.lines.join(", ")})`,
  );
  changedCount += 1;
  if (!dryRun) writeFileSync(full, result.text);
}

// A run with a bad choice, or a file that could not be read, writes NOTHING: every `--ref-first`
// file above only queued its text; only a clean run puts any of it on disk.
const refFirstFailed = refFirst && !dryRun && (failed || anyBadChoices);
if (refFirst && !dryRun) {
  if (refFirstFailed) {
    console.log(
      "Run failed; no files were written. Fix the issue above and run it again.",
    );
  } else {
    for (const { full, text } of refFirstWrites) writeFileSync(full, text);
  }
}

// A failed run's summary says what it WOULD have done, never what it did: nothing above was
// written.
const suffix = dryRun ? " (dry run)" : refFirstFailed ? " (not written)" : "";
console.log(
  refFirst
    ? `${plural(totalRefs, "reference")} and ${plural(totalDropped, "dropped key")} in ${changedCount} of ${rels.length} files${suffix}`
    : dryRun
      ? `${changedCount} of ${rels.length} files would change`
      : `${changedCount} of ${rels.length} files upgraded`,
);
// a bad choice fails the run so it gets
// fixed, but `--dry-run` is a preview: it reports without failing.
process.exit(failed || (anyBadChoices && !dryRun) ? 1 : 0);

import { assetKind } from "./asset-kinds.mjs";
import {
  MergeBoundsError,
  MergeTooLargeError,
  threeWayYamlMerge,
} from "./three-way-merge.mjs";
import { threeWayTextMerge } from "./three-way-text-merge.mjs";

/**
 * DG-315 (owner decision 2026-11-05): which three-way merge a document kind
 * takes, or null when Atlas never merges it automatically. Diagrams,
 * components and profile files (projects, products) merge as YAML data;
 * Markdown documents and stories merge line by line, never parsed as
 * YAML. An Image asset (one picture object), a brand template (whose
 * version rules an approval enforces) and a catalog entry are never merged
 * at approval.
 */
export function proposalMergeMode(kind) {
  const entry = assetKind(kind);
  if (!entry) return null;
  if (
    entry.compare === "yaml" &&
    ["atlas-dialect", "profile-descriptor"].includes(entry.format)
  )
    return "yaml";
  if (entry.compare === "text" && ["markdown", "story"].includes(entry.format))
    return "text";
  return null;
}

/**
 * The merge a stale proposal's author reconciles with (DG-76 step 5): the
 * YAML merge for a kind compared as YAML (as before DG-315), the text merge
 * for a kind `proposalMergeMode` merges as text, else null (refused).
 */
export function reconcileMerge(kind) {
  if (assetKind(kind)?.compare === "yaml") return threeWayYamlMerge;
  return proposalMergeMode(kind) === "text" ? threeWayTextMerge : null;
}

/**
 * The approval merge of a stale proposal into its Public document: `base`
 * the text of the proposal's pinned base publication (null for none),
 * `current` the text of the document's current publication, `submitted`
 * the proposal's submitted text. The current text is the side whose layout
 * is kept (`ours` of the merge), the submitted change is applied on top.
 *
 * Returns `{ outcome: "merged", text }`, `{ outcome: "conflicts",
 * conflicts, truncated }` with each conflict labelled as a
 * ReconcileConflict is (`ours` the submitted side, `theirs` the current
 * one), or `{ outcome: "unavailable" }` for a kind that is not merged,
 * texts too large to merge (MERGE_LIMITS.maxInputBytes) or, for a YAML
 * merge, a text past a YAML resource bound (DG-440: a revision stored before
 * DG-64; never parsed). Pure.
 */
export function mergeIntoCurrent({ kind, base, current, submitted }) {
  const mode = proposalMergeMode(kind);
  if (mode === null) return { outcome: "unavailable" };
  const merge = mode === "yaml" ? threeWayYamlMerge : threeWayTextMerge;
  let result;
  try {
    result = merge({ base, ours: current, theirs: submitted });
  } catch (error) {
    if (
      error instanceof MergeTooLargeError ||
      error instanceof MergeBoundsError
    )
      return { outcome: "unavailable" };
    throw error;
  }
  if (result.yaml !== null) return { outcome: "merged", text: result.yaml };
  return {
    outcome: "conflicts",
    conflicts: result.conflicts.map((c) => ({
      path: c.path,
      base: c.base,
      ours: c.theirs,
      theirs: c.ours,
    })),
    truncated: result.truncated === true,
  };
}

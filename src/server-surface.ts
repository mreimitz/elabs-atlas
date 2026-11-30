/**
 * DG-35 — the React-free surface a Vite dev server loads with `ssrLoadModule` (the MCP parity
 * tests, `scripts/tests/helpers/spec-bridge.mjs`). Everything here must stay free of React, the DOM and
 * `lucide-react`: the MCP tools run it in Node. Add an export here, never a React module.
 */
import { loadComponentFiles, type LoadFile } from "./spec/compose/resolver";
import { checkText } from "./spec/check-text";
import {
  catalogLookupOf,
  type CatalogRefEntry,
} from "./spec/dialect/catalog-refs"; // DG-26
import { ICON_NAMES } from "./icons/icon-names";
export { setUploadedIconNames } from "./icons/icon-names"; // DG-97

export {
  checkText,
  type CheckedText,
  type DiagramIssue,
} from "./spec/check-text";
export { buildArchSchema, buildArchSchemaV2 } from "./spec/dialect/schema";
export {
  DIAGRAM_KINDS,
  IMPLEMENTED_KINDS, // DG-99
  diagramKind,
} from "./spec/dialect/types"; // DG-91
export { KIND_BEST_FOR, KIND_LABELS } from "./chrome/kind-chrome"; // DG-99
export { parseArchYaml } from "./spec/dialect";
export { starterBody, starterMeta } from "./workspace/starters-core"; // DG-91 D4
export {
  pathSegments,
  appendEntries,
  applyEdits,
  moveEntry,
  removeEntries,
  renameEntryKey, // DG-26
  setEntriesKeys,
  setEntryKeys,
  setFlowKeys,
} from "./spec/dialect/write-back";
export { flowItem, nodeItem } from "./spec/dialect/entry-text";
export { componentOccurrences } from "./spec/compose/component-occurrences"; // DG-110
export { entrySnippet } from "./catalog/entry-snippet"; // DG-24
export { upgradeText } from "./spec/dialect/upgrade"; // DG-26
export {
  flowFromDirectionText, // DG-122 A
  type FlowUpgradeChange,
  type FlowUpgradeKept,
  type FlowUpgradeResult,
} from "./spec/dialect/upgrade";
export {
  hasCatalogRef,
  refFirstText,
  type RefChoices,
  type RefFirstChange,
  type RefFirstOptions,
  type RefFirstResult,
} from "./spec/dialect/upgrade"; // DG-26 (1b)
export {
  catalogRefsOf,
  diagramRefsOf,
  refFileOf,
  refForm,
} from "./spec/dialect/ids"; // DG-26
export {
  catalogLookupOf,
  refHints,
  suppliedBy,
  type CatalogRefEntry,
} from "./spec/dialect/catalog-refs"; // DG-26 (1b)
export { ICON_NAMES };

/**
 * `checkText` against the app's own icon names — what the browser's compile checks. `catalog`
 * (readAll's entries, DG-26 1b) resolves `ref: catalog/…`; without it, references stay as
 * written.
 */
export function checkDiagram(
  text: string,
  catalog?: readonly CatalogRefEntry[],
) {
  return checkText(
    text,
    ICON_NAMES,
    catalog ? { catalog: catalogLookupOf(catalog) } : {},
  );
}

/** Resolve workspace references before validating or accepting any MCP write. */
export async function checkDiagramResolved(
  text: string,
  loadFile: LoadFile,
  catalog?: readonly CatalogRefEntry[],
) {
  const initial = checkDiagram(text, catalog);
  const files = initial.ast
    ? await loadComponentFiles(initial.ast, loadFile)
    : new Map();
  return checkText(text, ICON_NAMES, {
    files,
    catalog: catalog ? catalogLookupOf(catalog) : undefined,
  });
}

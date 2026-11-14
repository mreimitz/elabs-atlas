/**
 * DG-285: the referenced-diagram popup's words and pure helpers, kept free of imports so the
 * hosted folder line (`managed/reference-hosted`) and the card reach them without joining the
 * canvas's import cycle (DG-219 bound, `core-ui-imports.test.mjs`).
 *
 * Every word lives in `REFERENCE_LABELS` (`conventions/i18n-strings`).
 */
import type { MouseEvent } from "react";

export const REFERENCE_LABELS = {
  expand: "Expand preview",
  expandOf: (name: string) => `Expand preview of ${name}`,
  open: "Open diagram",
  usages: "View usages",
  usagesOf: (name: string) => `View usages of ${name}`,
  scope: (folder: string) => `In ${folder}`,
  technical: "Technical details",
  reference: "Reference",
  copy: "Copy",
  untitled: "Untitled diagram",
} as const;

/**
 * The popup's name for a referenced diagram. A diagram without a `title:` is named after its
 * file, and a hosted file is named by the document's id (an embedded one `component-N`): the
 * popup says the document's own title instead, or "Untitled diagram" while it is unknown or the
 * reader may not read it, never the storage name (RS-24, concealment).
 */
export function referenceName(
  name: string,
  componentPath: string,
  documentTitle: string | null | undefined,
): string {
  const stem = componentPath
    .split("/")
    .at(-1)
    ?.replace(/\.ya?ml$/i, "");
  if (name !== stem) return name;
  return documentTitle || REFERENCE_LABELS.untitled;
}

/** The YAML reference of a workspace file (`components/x.yaml` → `ws/components/x`). */
export const referenceOf = (componentPath: string): string =>
  `ws/${componentPath.replace(/\.ya?ml$/i, "")}`;

/** A plain click: Atlas opens it in place; a modified one is the browser's (new tab, …). */
export const plainClick = (event: MouseEvent) =>
  !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

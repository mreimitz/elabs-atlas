/**
 * DG-187 (owner 2026-10-24): a diagram's "Import YAML" becomes "Replace content…", placed after
 * Export. It picks a `.yaml` file, then asks before anything is written (the action host's
 * confirmation, `replace-content`); only the confirmed text reaches the open document, as an
 * edit the autosave saves like any other. Cancelling the picker or the question writes nothing.
 * The words and the size rule live here; `startReplaceContent` (document-chrome.tsx) runs it.
 */
import { maxSourceBytes } from "./editing/managed-editing";
import type { DocumentKind } from "./guards";

export const REPLACE_CONTENT_LABELS = {
  title: (name: string) => `Replace the content of “${name}”?`,
  description: (file: string) =>
    `The text of this diagram is replaced with the contents of “${file}”. Nothing changes if you cancel.`,
  confirm: "Replace content",
  tooLarge: (file: string) => `“${file}” is too large to use here.`,
  notWritable: (file: string) =>
    `“${file}” was not used: the content can only be replaced in the Technical lens of the diagram itself.`,
} as const;

/** Whether `text` may replace a `kind` document's text (its size is within the limit). */
export function replacementFits(kind: DocumentKind, text: string): boolean {
  return new TextEncoder().encode(text).length <= maxSourceBytes(kind);
}

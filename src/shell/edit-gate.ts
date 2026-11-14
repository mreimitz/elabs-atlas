/**
 * DG-315 — the one question the mode store asks before a document enters edit mode: does the
 * page that shows it answer the request itself? A Public item asks its author how to edit
 * (a copy in Personal or live), and a Public reader's Edit makes their copy instead. Dependency
 * free, so `shell/mode-store.ts` imports it without a cycle; the managed document page provides
 * the answer for its document. Without one (local files, tests) every request goes ahead.
 */

/** True when the page took the request over (a dialog opened, a copy is being made). */
export type EditGate = () => boolean;

const gates = new Map<string, EditGate>();

/** The page for `documentId` answers its edit requests until the returned release runs. */
export function provideEditGate(
  documentId: string,
  gate: EditGate,
): () => void {
  gates.set(documentId, gate);
  return () => {
    if (gates.get(documentId) === gate) gates.delete(documentId);
  };
}

/** Whether a page took the request to edit `documentId` over (edit mode does not start). */
export function editTakenByGate(documentId: string | null): boolean {
  if (documentId === null) return false;
  return gates.get(documentId)?.() ?? false;
}

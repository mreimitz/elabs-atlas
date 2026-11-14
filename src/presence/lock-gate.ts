/**
 * DG-204 — the one thing the mode store asks of the draft lock: may this document enter edit
 * mode right now? Dependency free, so `shell/mode-store.ts` can import it without a cycle;
 * the presence host (`presence-host.ts`) installs the answer. Without a host (local files,
 * tests) nothing is ever blocked.
 */
export interface LockGate {
  /** True when another person holds the document's lock; also refreshes what is known. */
  blocksEdit(documentId: string): boolean;
}

let gate: LockGate | null = null;

export function setLockGate(next: LockGate | null): void {
  gate = next;
}

export function editBlockedByLock(documentId: string | null): boolean {
  return documentId !== null && gate !== null && gate.blocksEdit(documentId);
}

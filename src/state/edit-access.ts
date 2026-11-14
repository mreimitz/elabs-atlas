/**
 * DG-285 (RS-24 N05): which open documents can no longer be written, and the sentence that says
 * why. The hosted editor records it when the server refuses a save for good (access revoked:
 * 403; the document deleted: 404); the element edit modal reads it so its Save stops and its
 * staged values stay on screen instead of being written into text that can never be saved.
 * Dependency free, so core modules read it without importing the hosted client. Local files
 * and tests never record anything, so nothing is ever blocked there.
 */
import { createStore } from "./create-store";

export interface EditAccessState {
  /** Document path to the reason it can no longer be written. */
  revoked: Readonly<Record<string, string>>;
}

export const editAccessStore = createStore<EditAccessState>({ revoked: {} });

export const editAccessActions = {
  /** `path` can no longer be written; `reason` is the sentence shown. */
  revoke(path: string, reason: string) {
    if (editAccessStore.get().revoked[path] === reason) return;
    editAccessStore.set((state) => ({
      revoked: { ...state.revoked, [path]: reason },
    }));
  },
  /** `path` can be written again (a new read, a fresh session). */
  restore(path: string) {
    if (!(path in editAccessStore.get().revoked)) return;
    editAccessStore.set((state) => {
      const { [path]: _gone, ...rest } = state.revoked;
      return { revoked: rest };
    });
  },
};

/** Why `path` can no longer be written, or null when it can. */
export function editRevokedReason(path: string | null): string | null {
  return path === null ? null : (editAccessStore.get().revoked[path] ?? null);
}

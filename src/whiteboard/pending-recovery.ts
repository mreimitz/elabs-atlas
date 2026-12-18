/**
 * DG-541: what happens to a board's unsaved edits across pages. While the open board has unsaved
 * text, it is kept on this device (`pending-edits.ts`); a save, "Discard changes" or leaving it
 * saved lets that go. Opening the board again looks for what an earlier page left and offers it
 * (`WhiteboardRecovery`); nothing is put on the board until the person says so.
 *
 * While an offer is undecided, this page keeps no edits of its own on the device: they would
 * replace the offered ones. They are still saved as usual, and the offer then says that the board
 * has changed since. React-free.
 */
import { createStore, type Store } from "../state/create-store";
import type { ManagedEditing } from "../managed/editing/managed-editing";
import type { PendingEdit, PendingEdits } from "./pending-edits";

export interface RecoveryState {
  /** The edits offered for the board `offer.documentId`, or null. */
  offer: PendingEdit | null;
}

export interface PendingRecovery {
  store: Store<RecoveryState>;
  /** The board `documentId` is shown with `headText`: looks for edits an earlier page left. */
  look(documentId: string, headText: string): Promise<void>;
  /**
   * "Restore my changes": the board's current edits are saved first, then the offered text is
   * its unsaved text. False when that was not possible; the offer then stays.
   */
  restore(): Promise<boolean>;
  /** "Discard", once confirmed. */
  discard(): Promise<void>;
  dispose(): void;
}

export function createPendingRecovery({
  editing,
  pending,
  account,
  subscribeText,
}: {
  editing: ManagedEditing;
  pending: PendingEdits;
  account: () => string | null;
  /** Reports every change of the text a board is held in. */
  subscribeText: (listener: () => void) => () => void;
}): PendingRecovery {
  const store = createStore<RecoveryState>({ offer: null });
  /** The board whose offer is being read or waits for an answer. */
  let undecided: string | null = null;
  /** The board and account this page keeps edits for. */
  let kept: { account: string; documentId: string } | null = null;

  function sync(): void {
    const { documentId, loaded } = editing.store.get();
    const who = account();
    // No account: the session ended. What is kept stays for the next sign-in.
    if (who === null) {
      kept = null;
      return;
    }
    const board = loaded?.document.kind === "whiteboard" ? documentId : null;
    if (kept && (kept.documentId !== board || kept.account !== who)) {
      // Another document, or none: the edits were saved or dropped before it could open.
      if (kept.account === who) pending.saved(who, kept.documentId);
      kept = null;
    }
    if (board === null || undecided === board) return;
    if (editing.dirty()) {
      kept = { account: who, documentId: board };
      pending.note(who, board, () => editing.unsaved({ flush: false }) ?? null);
    } else if (kept && editing.heldText().get().path !== null) {
      pending.saved(who, board);
      kept = null;
    }
  }
  const decided = () => {
    undecided = null;
    store.set({ offer: null });
    sync();
  };
  const unsubscribers = [editing.store.subscribe(sync), subscribeText(sync)];

  return {
    store,
    async look(documentId, headText) {
      const who = account();
      if (who === null || undecided === documentId) return;
      // This page's own edits, or those a sign-in brought back, are the newest there are.
      const { documentId: open } = editing.store.get();
      if (open === documentId && (kept !== null || editing.dirty())) return;
      undecided = documentId;
      store.set({ offer: null });
      const found = await pending.read(who, documentId);
      if (undecided !== documentId) return;
      if (!found || account() !== who) return decided();
      if (found.text === headText) {
        // Saved after all: only the answer was lost.
        await pending.drop(who, documentId);
        if (undecided === documentId) decided();
        return;
      }
      store.set({ offer: found });
    },
    async restore() {
      const { offer } = store.get();
      if (!offer) return false;
      const open = editing.store.get().documentId;
      if (open !== offer.documentId || (await editing.settle()) !== null)
        return false;
      if (store.get().offer !== offer || !editing.recover(offer)) return false;
      const who = account();
      const same = !editing.dirty();
      decided();
      if (same && who !== null) await pending.drop(who, offer.documentId);
      return true;
    },
    async discard() {
      const { offer } = store.get();
      const who = account();
      if (!offer || who === null) return;
      await pending.drop(who, offer.documentId);
      if (store.get().offer === offer) decided();
    },
    dispose() {
      for (const unsubscribe of unsubscribers) unsubscribe();
    },
  };
}

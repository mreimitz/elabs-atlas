/**
 * DG-365: who takes Cmd/Ctrl+Z on the page. The diagram history's document-level listener
 * (`state/history.ts`, bound once at start in `main.tsx`) hears the key before any listener a
 * view binds later, and it takes the key even when it has nothing to undo. A view that keeps an
 * undo history of its own (a story's, `story-editor/story-history.ts`) claims the keys while it
 * binds them, and the diagram history leaves them to it. Claims nest; each release is idempotent.
 */
let claims = 0;

/** Claims the undo and redo keys for the caller's own history; returns the release. */
export function claimUndoKeys(): () => void {
  claims += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    claims -= 1;
  };
}

/** True while a view with its own history holds the undo and redo keys. */
export function undoKeysClaimed(): boolean {
  return claims > 0;
}

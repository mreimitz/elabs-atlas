/**
 * The mode of the document the tab shows, as core modules read it (DG-219). The shell's mode
 * store owns the answer and registers it here when it loads (`provideCurrentMode`), so undo
 * history can ask without importing the shell. Until then every document reads as view mode,
 * which is read-only: nothing can be undone or edited by accident.
 */
export type DocMode = "view" | "edit";

let read: () => DocMode = () => "view";

export function provideCurrentMode(source: () => DocMode): void {
  read = source;
}

/** The mode of the document the tab shows. */
export function currentMode(): DocMode {
  return read();
}

/**
 * DG-204 — wires the presence controller to the real shell: the mode store says which open
 * documents are in edit mode, `pagehide` releases, and the mode store's edit gate asks the
 * controller. One controller per page, started by the first lock banner that mounts.
 */
import { modeActions, modeStore } from "../shell/mode-store";
import { diagramStore } from "../state/diagram-store";
import { docKey } from "../state/override-key";
import { managedDocumentId, managedPath } from "../state/managed-path";
import { tabChangeStream } from "../managed/tab-change-stream";
import { createLockClient, onLockedSave } from "./lock-client";
import { setLockGate } from "./lock-gate";
import {
  createPresence,
  type Presence,
  type PresenceHost,
} from "./presence-store";

const shellHost: PresenceHost = {
  editing() {
    const { openPaths, modes } = modeStore.get();
    return openPaths.flatMap((path) => {
      const id = managedDocumentId(path);
      return id !== null && modes[path] === "edit" ? [id] : [];
    });
  },
  subscribe: (listener) => modeStore.subscribe(listener),
  leaveEdit(id) {
    const key = managedPath(id);
    if (docKey(diagramStore.get().path) === key) {
      // The same path as Leave after Escape: the unsaved text stays as the draft.
      modeActions.setMode("view", { keepDraft: true });
      if ((modeStore.get().modes[key] ?? "view") === "view") return true;
    }
    const { modes } = modeStore.get();
    if (docKey(diagramStore.get().path) === key) return false;
    modeStore.set({ modes: { ...modes, [key]: "view" } });
    return true;
  },
  enterEdit(id) {
    const key = managedPath(id);
    if (docKey(diagramStore.get().path) === key) modeActions.setMode("edit");
    else modeStore.set({ modes: { ...modeStore.get().modes, [key]: "edit" } });
  },
};

let current: Presence | null = null;

/** The page's presence controller, created on first use. */
export function presence(): Presence {
  if (current) return current;
  const client = createLockClient();
  // Owner decision 2026-11-13: a viewer's lock read follows the tab's change stream.
  current = createPresence({ client, host: shellHost, feed: tabChangeStream });
  const controller = current;
  setLockGate({ blocksEdit: (id) => controller.blocksEdit(id) });
  window.addEventListener("pagehide", () => controller.pageHide());
  onLockedSave((id, message) => controller.noteLockedSave(id, message));
  return controller;
}

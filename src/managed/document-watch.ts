/**
 * DG-210: Watch and Mute of one hosted document, offered in its File menu and in the tree's and
 * explorer's item menus. Watching brings every comment on the document into the person's inbox
 * even when they own nothing there; muting keeps every comment entry out, mentions included;
 * neither is the default (the owners, the thread's people and anyone mentioned). The state is
 * read when the File menu first shows a document or an item menu first opens on one, and kept for
 * the page load; until it is known, no menu offers either entry. An item menu in the tree, the
 * explorer or on Home waits for that first read before it opens (`documentWatchBeforeOpen`,
 * `useHeldContextMenu`, `useHeldDropdown`), so its first open already lists them.
 */
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { toast } from "@elabs-ai/components-ui";
import { createStore } from "../state/create-store";
import { managedErrorMessage, type ManagedClient } from "./client";
import type { WatchState } from "./guards";
import type { ActionOffer } from "./menu-entries";
import { managedClient } from "./store";

export const WATCH_LABELS = {
  watch: "Watch",
  unwatch: "Unwatch",
  mute: "Mute",
  unmute: "Unmute",
  watching: (title: string) => `Watching ${title}`,
  watchingDetail: "Every comment on it now comes to your inbox.",
  muted: (title: string) => `Muted ${title}`,
  mutedDetail: "No comment on it comes to your inbox, mentions included.",
  cleared: (title: string) => `Back to the usual notifications for ${title}`,
  clearedDetail:
    "Comments come to your inbox when you own it, take part or are mentioned.",
  failed: "Could not change notifications",
} as const;

/** How long an item menu waits for the state before it opens without Watch and Mute. */
export const WATCH_MENU_WAIT_MS = 2000;

/** Each document's known state; absent while unknown (the menu then offers neither entry). */
const states = createStore<{ byId: Readonly<Record<string, WatchState>> }>({
  byId: {},
});
/** The read of each document asked this page load, settled once its state is known or it failed. */
const reads = new Map<string, Promise<void>>();

function remember(documentId: string, state: WatchState): void {
  states.set(({ byId }) => ({ byId: { ...byId, [documentId]: state } }));
}

/** Read the state once per page load; a failure leaves it unknown and is asked again later. */
export function loadDocumentWatch(
  documentId: string,
  client: () => ManagedClient = managedClient,
): Promise<void> {
  const asked = reads.get(documentId);
  if (asked) return asked;
  const read = (async () => {
    try {
      remember(documentId, (await client().documentWatch(documentId)).state);
    } catch {
      reads.delete(documentId);
    }
  })();
  reads.set(documentId, read);
  return read;
}

/**
 * Before an item menu opens on a document: `null` when its state is known, else a promise that
 * settles once the read ends or after `wait` ms, so the menu opens with Watch and Mute in it.
 */
export function documentWatchBeforeOpen(
  documentId: string,
  wait = WATCH_MENU_WAIT_MS,
): Promise<void> | null {
  if (states.get().byId[documentId] !== undefined) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, wait);
  });
  return Promise.race([loadDocumentWatch(documentId), waited]).finally(() =>
    clearTimeout(timer),
  );
}

/** What a document menu waits on: both reads, either, or nothing (DG-315). */
export function bothBeforeOpen(
  first: Promise<void> | null,
  second: Promise<void> | null,
): Promise<void> | null {
  if (first && second)
    return Promise.all([first, second]).then(() => undefined);
  return first ?? second;
}

/** What a menu waits on before it opens: a promise, else nothing (it opens at once). */
export type BeforeOpen = () => Promise<void> | null | void;

/**
 * A right-click menu's trigger handler that holds the open while `before` runs, then asks again
 * where the first right-click was (Shift+F10 sends the same event). Call it last in the
 * trigger's `onContextMenu`; a right-click while held opens nothing more.
 */
export function useHeldContextMenu(): (
  event: ReactMouseEvent<HTMLElement>,
  before: BeforeOpen,
) => void {
  const holding = useRef(false);
  const reopening = useRef(false);
  return (event, before) => {
    if (reopening.current) {
      reopening.current = false;
      return;
    }
    if (holding.current) {
      event.preventDefault();
      return;
    }
    const reading = before();
    if (!reading) return;
    event.preventDefault();
    holding.current = true;
    const target = event.currentTarget;
    const { clientX, clientY } = event;
    void reading.then(() => {
      holding.current = false;
      if (!target.isConnected) return;
      reopening.current = true;
      target.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX,
          clientY,
        }),
      );
      reopening.current = false;
    });
  };
}

/** A "…" menu's `open` and `onOpenChange` that hold the open while `before` runs. */
export function useHeldDropdown(before?: BeforeOpen): {
  open: boolean;
  onOpenChange: (next: boolean) => void;
} {
  const [open, setOpen] = useState(false);
  const holding = useRef(false);
  return {
    open,
    onOpenChange(next) {
      if (!next) return setOpen(false);
      if (holding.current) return;
      const reading = before?.();
      if (!reading) return setOpen(true);
      holding.current = true;
      void reading.then(() => {
        holding.current = false;
        setOpen(true);
      });
    },
  };
}

/** Set the state, and say what changed. */
export async function setDocumentWatch(
  document: { id: string; title: string },
  state: WatchState,
  client: () => ManagedClient = managedClient,
): Promise<void> {
  try {
    const result = await client().setDocumentWatch(document.id, state);
    remember(document.id, result.state);
    if (result.state === "watch")
      toast.success(WATCH_LABELS.watching(document.title), {
        description: WATCH_LABELS.watchingDetail,
      });
    else if (result.state === "mute")
      toast.success(WATCH_LABELS.muted(document.title), {
        description: WATCH_LABELS.mutedDetail,
      });
    else
      toast.success(WATCH_LABELS.cleared(document.title), {
        description: WATCH_LABELS.clearedDetail,
      });
  } catch (error) {
    toast.error(WATCH_LABELS.failed, {
      description: managedErrorMessage(error),
    });
  }
}

/** Every document's known state, without reading any (the item menus read on opening). */
export function useDocumentWatchStates(): Readonly<Record<string, WatchState>> {
  return useSyncExternalStore(states.subscribe, states.get, states.get).byId;
}

/** The document's state, read on first use; `null` while unknown. */
export function useDocumentWatch(
  documentId: string | undefined,
): WatchState | null {
  const { byId } = useSyncExternalStore(
    states.subscribe,
    states.get,
    states.get,
  );
  useEffect(() => {
    if (documentId) void loadDocumentWatch(documentId);
  }, [documentId]);
  return documentId ? (byId[documentId] ?? null) : null;
}

/** The two File menu entries' words for `state`: each one toggles its own state. */
export function watchMenuLabels(state: WatchState): {
  watch: string;
  mute: string;
} {
  return {
    watch: state === "watch" ? WATCH_LABELS.unwatch : WATCH_LABELS.watch,
    mute: state === "mute" ? WATCH_LABELS.unmute : WATCH_LABELS.mute,
  };
}

/** The Watch and Mute offers for `document` in `state`: each toggles its own state. */
export function watchOffers(
  document: { id: string; title: string },
  state: WatchState,
): { watch: ActionOffer; mute: ActionOffer } {
  const labels = watchMenuLabels(state);
  return {
    watch: {
      label: labels.watch,
      run: () =>
        void setDocumentWatch(
          document,
          state === "watch" ? "default" : "watch",
        ),
    },
    mute: {
      label: labels.mute,
      run: () =>
        void setDocumentWatch(document, state === "mute" ? "default" : "mute"),
    },
  };
}

/** Tests only: forget every known state. */
export function resetDocumentWatch(): void {
  reads.clear();
  states.set({ byId: {} });
}

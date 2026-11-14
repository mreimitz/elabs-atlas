/**
 * The workspace event stream (DG-21, DG-24), dependency free so core services (the catalog,
 * the style configuration) can listen without importing the shell's live reload, which pulls
 * in the workspace store and toasts (DG-219). One `EventSource` on `/api/workspace/events`,
 * shared by every user and closed when the last one lets go. `workspace/live-reload.ts` adds
 * the open tab's Reload / Keep question and the tree refresh on top.
 */
/** The SSE stream of file changes; `workspace/client.ts` re-exports it with its other routes. */
export const WORKSPACE_EVENTS_URL = "/api/workspace/events";

/** One file change on the stream; `workspace/client.ts` re-exports it. */
export interface WorkspaceEvent {
  type: "add" | "change" | "unlink" | "addDir" | "unlinkDir";
  path: string;
  mtime?: number;
}

export type WorkspaceEventListener = (event: WorkspaceEvent) => void;

const listeners = new Set<WorkspaceEventListener>();
const reopenListeners = new Set<() => void>();
export function onWorkspaceReopen(listener: () => void): () => void {
  reopenListeners.add(listener);
  return () => {
    reopenListeners.delete(listener);
  };
}

/** Every workspace event, after the open file and the tree have been handled (DG-26). */
export function onWorkspaceEvent(listener: WorkspaceEventListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** DG-24: a NAMED server event's `data` (`event: <type>` frames; `onmessage` never sees them). */
export type ServerEventListener = (data: string) => void;

const named = new Map<string, Set<ServerEventListener>>();
const sources = new Set<EventSource>();
const attached = new WeakMap<EventSource, Set<string>>();

function attach(source: EventSource, type: string) {
  const types = attached.get(source) ?? new Set<string>();
  if (types.has(type)) return;
  types.add(type);
  attached.set(source, types);
  source.addEventListener(type, (message) => {
    const data = (message as MessageEvent<string>).data;
    named.get(type)?.forEach((listener) => listener(data));
  });
}

/**
 * DG-24: listen to one named event on the workspace stream (`catalog`: a catalog file changed;
 * the server's `send(type, data)` in `workspace-plugin.mjs`). Works whenever the stream opens
 * or reopens.
 */
export function onServerEvent(
  type: string,
  listener: ServerEventListener,
): () => void {
  let set = named.get(type);
  if (!set) {
    set = new Set();
    named.set(type, set);
  }
  set.add(listener);
  for (const source of sources) attach(source, type);
  return () => {
    set.delete(listener);
  };
}

/** One transport, shared by shell services, core services and standalone pictures. */
const streamOpenListeners = new Set<() => void>();
let shared: { source: EventSource; users: number } | null = null;
export function acquireStream(): () => void {
  if (!shared) {
    const source = new EventSource(WORKSPACE_EVENTS_URL);
    shared = { source, users: 0 };
    sources.add(source);
    for (const type of named.keys()) attach(source, type);
    let opened = false;
    source.onopen = () => {
      streamOpenListeners.forEach((listener) => listener());
      if (opened) reopenListeners.forEach((listener) => listener());
      opened = true;
    };
    source.onmessage = (message: MessageEvent<string>) => {
      let event: WorkspaceEvent;
      try {
        event = JSON.parse(message.data) as WorkspaceEvent;
      } catch {
        return;
      }
      listeners.forEach((listener) => listener(event));
    };
  }
  const owned = shared;
  owned.users += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    owned.users -= 1;
    if (owned.users === 0) {
      sources.delete(owned.source);
      owned.source.close();
      if (shared === owned) shared = null;
    }
  };
}

/** Observe a file and reconnects without mounting a document tab, autosave or toast behavior. */
export function watchPath(path: string, onChange: () => void): () => void {
  const offEvent = onWorkspaceEvent((event) => {
    if (event.path === path) onChange();
  });
  // Catch writes between the first GET and connection establishment, as well as reconnects.
  streamOpenListeners.add(onChange);
  const release = acquireStream();
  return () => {
    offEvent();
    streamOpenListeners.delete(onChange);
    release();
  };
}

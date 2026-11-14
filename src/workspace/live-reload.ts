/**
 * DG-21 — live reload (plan V6): one `EventSource` on `/api/workspace/events`. A change to the
 * open file from outside the tab (another editor, Finder, an LLM session through the MCP
 * server) reloads it silently when the tab has no unsaved edits, and asks Reload / Keep when
 * it has. Any event refreshes the tree. DG-26 subscribes with `onWorkspaceEvent` (a
 * referenced diagram's source changed → re-resolve its `ref`).
 */
import { useEffect } from "react";
import { toast } from "@elabs-ai/components-ui";
import {
  acquireStream,
  onServerEvent,
  onWorkspaceEvent,
  onWorkspaceReopen,
} from "../state/workspace-events"; // DG-219
import { workspaceActions, workspaceStore } from "./workspace-store";

/** The strings, in one place (`conventions/i18n-strings`). */
const LIVE_RELOAD_LABELS = {
  changedTitle: (path: string) => `“${path}” changed on disk`,
  changedDetail:
    "This tab has unsaved edits. Reload the file, or keep your text and save it over the file.",
  reload: "Reload",
  keep: "Keep mine",
  goneTitle: (path: string) => `“${path}” left the workspace`,
  goneDetail: "It was moved or deleted outside this tab. The text stays open here, unsaved.",
  failed: "Could not read the changed file",
} as const;

/** One toast per question: a second change while it is open replaces it. */
const CONFLICT_TOAST_ID = "workspace-changed-on-disk";
/** Tree refreshes coalesce: an atomic write or a folder move is a burst of events. */
const REFRESH_DELAY_MS = 50;

// The transport lives in `state/workspace-events.ts` (DG-219); its listeners stay reachable here.
export {
  onServerEvent,
  onWorkspaceEvent,
  onWorkspaceReopen,
  watchPath,
  type ServerEventListener,
  type WorkspaceEventListener,
} from "../state/workspace-events";

/** The open file changed on disk while the tab has unsaved edits: Reload or Keep. */
export function askAboutDiskChange(path: string): void {
  toast(LIVE_RELOAD_LABELS.changedTitle(path), {
    id: CONFLICT_TOAST_ID,
    description: LIVE_RELOAD_LABELS.changedDetail,
    duration: Infinity,
    action: {
      label: LIVE_RELOAD_LABELS.reload,
      onClick: () => void workspaceActions.resolveConflict("reload"),
    },
    cancel: {
      label: LIVE_RELOAD_LABELS.keep,
      onClick: () => void workspaceActions.resolveConflict("keep"),
    },
  });
}

/** Take the Reload / Keep question down: its conflict is gone ("Close without saving"). */
export function dismissDiskChange(): void {
  toast.dismiss(CONFLICT_TOAST_ID);
}

/** The open file was moved or trashed outside the tab. */
export function tellFileGone(path: string): void {
  toast.warning(LIVE_RELOAD_LABELS.goneTitle(path), {
    id: CONFLICT_TOAST_ID,
    description: LIVE_RELOAD_LABELS.goneDetail,
  });
}

async function checkOpenFile(path: string, mtime: number | undefined) {
  try {
    const outcome = await workspaceActions.checkDisk(path, mtime);
    if (outcome === "conflict") askAboutDiskChange(path);
    else if (outcome === "gone") tellFileGone(path);
  } catch (error) {
    toast.error(LIVE_RELOAD_LABELS.failed, {
      description: error instanceof Error ? error.message : String(error),
    });
  }
}

/** The shell adds its tree/conflict behavior to the shared transport. */
export function startLiveReload(): () => void {
  let refresh: ReturnType<typeof setTimeout> | undefined;
  const refreshSoon = () => {
    clearTimeout(refresh);
    refresh = setTimeout(
      () => void workspaceActions.refreshTree().catch(() => {}),
      REFRESH_DELAY_MS,
    );
  };
  refreshSoon();
  const offReopen = onWorkspaceReopen(() => {
    const path = workspaceStore.get().current?.path;
    if (path) void checkOpenFile(path, undefined);
    refreshSoon();
  });
  const offEvent = onWorkspaceEvent((event) => {
    if (event.path === workspaceStore.get().current?.path && event.type !== "addDir") {
      if (event.type === "unlink") void checkOpenFile(event.path, undefined);
      else if (event.type === "add" || event.type === "change")
        void checkOpenFile(event.path, event.mtime);
    }
    refreshSoon();
  });
  const offComponent = onServerEvent("component", refreshSoon);
  const release = acquireStream();
  return () => {
    offComponent();
    clearTimeout(refresh);
    offEvent();
    offReopen();
    release();
  };
}

/** Mount once, in an always-rendered part of the shell. */
export function useLiveReload(): void {
  useEffect(() => startLiveReload(), []);
}

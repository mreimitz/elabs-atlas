/**
 * DG-157: the upload dialog's queue, as a small React-free state machine. One request per file,
 * one request at a time. A file goes waiting -> uploading (bytes sent) -> checking (all bytes
 * sent, the server is validating) -> added | failed | cancelled. The dialog subscribes and draws;
 * the tests drive it with a fake upload function.
 */
import { isAbort, managedErrorMessage } from "../client";
import {
  MEDIA_NAME_MAX,
  buildMediaTree,
  type MediaFolder,
  type MediaItem,
  type MediaListing,
  type MediaTreeNode,
} from "../document-media";
import { isAssetContentType } from "../document-assets";
import { IMAGE_LABELS } from "./images";

/** What the queue needs to know of a file. */
export interface QueuedFile {
  name: string;
  type: string;
  size?: number;
}

export type MediaUploadState =
  | { status: "waiting" }
  | { status: "uploading"; sent: number; total: number }
  | { status: "checking" }
  | { status: "added"; item: MediaItem }
  | { status: "failed"; message: string; retryable: boolean }
  | { status: "cancelled" };

export interface MediaUploadEntry<F extends QueuedFile = File> {
  id: string;
  file: F;
  /** The name the picture is filed under (the server adds " (2)" on a clash). */
  name: string;
  /** The folder it is filed in; `null` is the Media top level. */
  folderId: string | null;
  state: MediaUploadState;
}

export interface MediaUploadInput {
  name: string;
  folderId: string | null;
}

export interface MediaUploadOptions {
  signal: AbortSignal;
  onProgress: (sent: number, total: number) => void;
}

export type MediaUploadFn<F extends QueuedFile = File> = (
  file: F,
  input: MediaUploadInput,
  options: MediaUploadOptions,
) => Promise<MediaItem>;

export const DEFAULT_PICTURE_NAME = "Picture";

/**
 * The name a file is filed under: its file name without the extension, trimmed and cut to 100
 * characters; "Picture" when nothing is left.
 */
export function defaultMediaName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  // Bidi embedding, override and isolate controls are dropped (a file name could otherwise show
  // reversed); other format characters such as zero-width joiners stay. Control characters (a
  // tab, a newline) become spaces; runs of whitespace collapse.
  const clean = stem
    .replace(/[\u202A-\u202E\u2066-\u2069]/gu, "")
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const cut = [...clean].slice(0, MEDIA_NAME_MAX).join("").trim();
  return cut || DEFAULT_PICTURE_NAME;
}

/** The sentence a failed upload shows: the server's own refusal, else the generic one. */
export function uploadFailureMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "")
    return error.message;
  return managedErrorMessage(error);
}

export type MediaUploadQueue<F extends QueuedFile = File> = ReturnType<
  typeof createMediaUploadQueue<F>
>;

/** `true` while an entry is still in flight or about to be. */
export function isActive(state: MediaUploadState): boolean {
  return (
    state.status === "waiting" ||
    state.status === "uploading" ||
    state.status === "checking"
  );
}

export function createMediaUploadQueue<F extends QueuedFile = File>(options: {
  upload: MediaUploadFn<F>;
  supports?: (file: F) => boolean;
  nextId?: () => string;
}) {
  const supports =
    options.supports ?? ((file: F) => isAssetContentType(file.type));
  let counter = 0;
  const nextId = options.nextId ?? (() => `upload-${++counter}`);
  let entries: readonly MediaUploadEntry<F>[] = [];
  let current: { id: string; controller: AbortController } | null = null;
  const listeners = new Set<() => void>();

  const emit = () => listeners.forEach((listener) => listener());
  const patch = (id: string, state: MediaUploadState) => {
    entries = entries.map((entry) =>
      entry.id === id ? { ...entry, state } : entry,
    );
    emit();
  };

  async function run(entry: MediaUploadEntry<F>) {
    const controller = new AbortController();
    current = { id: entry.id, controller };
    patch(entry.id, { status: "uploading", sent: 0, total: 0 });
    try {
      const item = await options.upload(
        entry.file,
        { name: entry.name, folderId: entry.folderId },
        {
          signal: controller.signal,
          onProgress: (sent, total) => {
            if (current?.id !== entry.id || controller.signal.aborted) return;
            patch(
              entry.id,
              total > 0 && sent >= total
                ? { status: "checking" }
                : { status: "uploading", sent, total },
            );
          },
        },
      );
      // A picture the server filed stays filed, even when the dialog closed meanwhile.
      patch(entry.id, { status: "added", item });
    } catch (error) {
      if (controller.signal.aborted || isAbort(error))
        patch(entry.id, { status: "cancelled" });
      else
        patch(entry.id, {
          status: "failed",
          message: uploadFailureMessage(error),
          retryable: true,
        });
    } finally {
      current = null;
      pump();
    }
  }

  function pump() {
    if (current) return;
    const next = entries.find((entry) => entry.state.status === "waiting");
    if (next) void run(next);
  }

  return {
    get: (): readonly MediaUploadEntry<F>[] => entries,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Queue files for `folderId`. A type the client knows is unsupported fails at once. */
    add(files: readonly F[], folderId: string | null): string[] {
      const created: MediaUploadEntry<F>[] = files.map((file) => ({
        id: nextId(),
        file,
        name: defaultMediaName(file.name),
        folderId,
        state: supports(file)
          ? { status: "waiting" }
          : { status: "failed", message: IMAGE_LABELS.type, retryable: false },
      }));
      entries = [...entries, ...created];
      emit();
      pump();
      return created.map((entry) => entry.id);
    },
    /** Try a failed file again, in its place in the queue. */
    retry(id: string) {
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.state.status !== "failed" || !entry.state.retryable)
        return;
      patch(id, { status: "waiting" });
      pump();
    },
    /** Drop a waiting, failed or cancelled file. A file in flight or added stays. */
    remove(id: string) {
      const entry = entries.find((e) => e.id === id);
      if (!entry || entry.state.status === "added" || isInFlight(entry.state))
        return;
      entries = entries.filter((e) => e.id !== id);
      emit();
    },
    /** The dialog closes: waiting files are cancelled and the running upload is aborted. */
    cancelAll() {
      entries = entries.map((entry) =>
        entry.state.status === "waiting"
          ? { ...entry, state: { status: "cancelled" } }
          : entry,
      );
      emit();
      current?.controller.abort();
    },
  };
}

function isInFlight(state: MediaUploadState): boolean {
  return state.status === "uploading" || state.status === "checking";
}

// ── Words ───────────────────────────────────────────────────────────────────────────────

/** The status sentence of a row. */
export function statusSentence(state: MediaUploadState): string {
  switch (state.status) {
    case "waiting":
      return "Waiting";
    case "uploading":
      return state.total > 0
        ? `Uploading, ${Math.floor((state.sent / state.total) * 100)}%`
        : "Uploading";
    case "checking":
      return "Checking";
    case "added":
      return "Added";
    case "failed":
      return state.message;
    case "cancelled":
      return "Cancelled";
  }
}

/** "3 of 4 pictures added": cancelled files do not count. */
export function summarySentence(
  entries: readonly MediaUploadEntry<QueuedFile>[],
): string {
  const counted = entries.filter((e) => e.state.status !== "cancelled");
  const added = counted.filter((e) => e.state.status === "added").length;
  return `${added} of ${counted.length} ${counted.length === 1 ? "picture" : "pictures"} added`;
}

/**
 * What a screen reader hears when the queue goes from `before` to `after`: each file's start,
 * success and failure, and a final count once nothing is left to do.
 */
export function announcementsBetween(
  before: readonly MediaUploadEntry<QueuedFile>[],
  after: readonly MediaUploadEntry<QueuedFile>[],
): string[] {
  const spoken: string[] = [];
  for (const entry of after) {
    const was = before.find((e) => e.id === entry.id)?.state.status;
    const now = entry.state.status;
    if (was === now) continue;
    const name = entry.file.name;
    if (now === "uploading" && was !== "checking")
      spoken.push(`Uploading ${name}.`);
    else if (now === "added") spoken.push(`${name} added.`);
    else if (now === "failed")
      spoken.push(`${name} failed. ${entry.state.message}`);
  }
  const wasBusy = before.some((e) => isActive(e.state));
  const nowBusy = after.some((e) => isActive(e.state));
  if (wasBusy && !nowBusy) spoken.push(`${summarySentence(after)}.`);
  return spoken;
}

// ── The dialog's lists ──────────────────────────────────────────────────────────────────

export const MEDIA_TOP_LABEL = "Media";
/** The folder picker's value for the Media top level. */
export const TOP_FOLDER_VALUE = "top";

/** The folders depth-first as picker options, the top level first. */
export function folderOptions(
  listing: Pick<MediaListing, "folders" | "items"> | null,
  /** Folders just created that the listing may not hold yet. */
  extra: readonly MediaFolder[] = [],
): { value: string; label: string; depth: number }[] {
  const out: { value: string; label: string; depth: number }[] = [
    { value: TOP_FOLDER_VALUE, label: MEDIA_TOP_LABEL, depth: 0 },
  ];
  const known = new Set(listing?.folders.map((f) => f.id));
  const folders = [
    ...(listing?.folders ?? []),
    ...extra.filter((f) => !known.has(f.id)),
  ];
  if (folders.length === 0) return out;
  const walk = (nodes: MediaTreeNode[], depth: number) => {
    for (const node of nodes) {
      out.push({ value: node.folder.id, label: node.folder.name, depth });
      walk(node.folders, depth + 1);
    }
  };
  walk(buildMediaTree({ folders, items: [] }).folders, 1);
  return out;
}

/** "Media / Diagrams / Q3" for a folder id; "Media" for the top level. */
export function folderPath(
  folders: readonly MediaFolder[],
  folderId: string | null,
): string {
  const names: string[] = [];
  const seen = new Set<string>();
  let at = folderId;
  while (at !== null && !seen.has(at)) {
    seen.add(at);
    const folder = folders.find((f) => f.id === at);
    if (!folder) break;
    names.unshift(folder.name);
    at = folder.parentId;
  }
  return [MEDIA_TOP_LABEL, ...names].join(" / ");
}

/**
 * The list box's pictures: the ones added in this dialog first (upload order), then the other
 * pictures of the document by name. A just-added picture shows before the listing reloads.
 */
export function listboxPictures(
  entries: readonly MediaUploadEntry<{ name: string; type: string }>[],
  listing: Pick<MediaListing, "folders" | "items"> | null,
): MediaItem[] {
  const session: MediaItem[] = [];
  for (const entry of entries)
    if (entry.state.status === "added") session.push(entry.state.item);
  const taken = new Set(session.map((item) => item.id));
  const rest = (listing?.items ?? [])
    .filter((item) => !taken.has(item.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...session, ...rest];
}

export type ListboxKeyResult =
  | { kind: "move"; index: number }
  | { kind: "toggle" }
  | { kind: "insert" }
  | { kind: "none" };

/** What a key does in the picture list box: arrows, Home and End move; Space ticks; Enter inserts. */
export function listboxKey(
  key: string,
  index: number,
  count: number,
): ListboxKeyResult {
  if (count === 0) return { kind: "none" };
  switch (key) {
    case "ArrowDown":
      return { kind: "move", index: Math.min(index + 1, count - 1) };
    case "ArrowUp":
      return { kind: "move", index: Math.max(index - 1, 0) };
    case "Home":
      return { kind: "move", index: 0 };
    case "End":
      return { kind: "move", index: count - 1 };
    case " ":
      return { kind: "toggle" };
    case "Enter":
      return { kind: "insert" };
    default:
      return { kind: "none" };
  }
}

/** Escape pressed inside the new-folder name field ends that field only, not the dialog. */
export function escapeStaysInFolderName(
  target: { closest?: (selector: string) => unknown } | null,
): boolean {
  return Boolean(target?.closest?.("[data-media-folder-name]"));
}

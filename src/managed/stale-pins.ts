/**
 * DG-469: a document revision's stale embed pins in the document bar. Each save pins every `ws/`
 * embed to the revision its author saw then; when an embedded diagram is edited later, the
 * revision still shows the pinned one. The revision references answer lists those pins
 * (`stalePins`) only for a person who may save the document. The document page publishes the
 * list of the head revision it shows (`staleAnswer`); the bar shows the notice and the Update
 * pins action while it is not empty (`useStalePins`). Update pins saves the head's own text again,
 * unchanged, through the editor's save (the document's ETag, its head as the expected revision),
 * and the server pins every embed to its current head. Someone else's save in between is the
 * save's 412, which asks the person to reload.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import { isManagedApiError, type ManagedClient } from "./client";
import {
  DOCUMENT_SCHEMA_VERSION,
  type EditingLoaded,
  type ManagedEditing,
} from "./editing/managed-editing";
import type { ManagedDocument, StalePin } from "./guards";

export const STALE_PINS_LABELS = {
  /** Owner wording (DG-469): "1 embed changed since this revision pinned it". */
  notice: (count: number) =>
    count === 1
      ? "1 embed changed since this revision pinned it"
      : `${count} embeds changed since this revision pinned them`,
  hint: "Embedded parts were edited after this revision was saved. Update pins shows their current versions.",
  action: "Update pins",
  /** The summary of the revision Update pins saves. */
  summary: "Update pins",
  updated: "Pins updated",
  unsaved: "Save or undo your changes first, then update the pins.",
  conflict:
    "Someone saved this document in the meantime. Reload it, then update the pins.",
  failed: "Atlas could not update the pins",
  /** A proposal's review: the submitted revision's pins older than their head. */
  reviewTitle: (count: number) =>
    count === 1
      ? "1 embed is older than its current version"
      : `${count} embeds are older than their current versions`,
  reviewHint:
    "Readers will see these embeds as this revision pinned them, not as they are now.",
  reviewRow: (pinned: string, head: string) =>
    `pinned version saved ${pinned}, current version saved ${head}`,
} as const;

/** A pin's time as the review lists it: the date and minute, in UTC so it reads the same anywhere. */
export function pinTime(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

interface State {
  /** `documentId:revisionId` of the revision the list belongs to, or null. */
  key: string | null;
  pins: readonly StalePin[];
}

const NONE: readonly StalePin[] = Object.freeze([]);
const keyOf = (documentId: string, revisionId: string) =>
  `${documentId}:${revisionId}`;

export const stalePinsStore = createStore<State>({ key: null, pins: NONE });

export const stalePinsActions = {
  /** The page's references answer for this revision: its stale pins, none when absent. */
  show(
    documentId: string,
    revisionId: string,
    pins: readonly StalePin[] | undefined,
  ) {
    stalePinsStore.set({
      key: keyOf(documentId, revisionId),
      pins: pins && pins.length > 0 ? pins : NONE,
    });
  },
  /** The page for this revision left: forget its list (another may already show its own). */
  clear(documentId: string, revisionId: string) {
    if (stalePinsStore.get().key !== keyOf(documentId, revisionId)) return;
    stalePinsStore.set({ key: null, pins: NONE });
  },
};

/** The stale pins of `revisionId` of `documentId`, empty unless its page published them. */
export function stalePinsOf(
  state: State,
  documentId: string,
  revisionId: string,
): readonly StalePin[] {
  return state.key === keyOf(documentId, revisionId) ? state.pins : NONE;
}

export function useStalePins(
  documentId: string | null,
  revisionId: string | null,
): readonly StalePin[] {
  const read = () =>
    documentId === null || revisionId === null
      ? NONE
      : stalePinsOf(stalePinsStore.get(), documentId, revisionId);
  return useSyncExternalStore(stalePinsStore.subscribe, read, read);
}

/**
 * Why Update pins failed, in words: `conflict` when the save was refused as stale (412, or a 409
 * `conflict`, which also carries a publication landed since and a document in review).
 */
export function updatePinsFailure(error: unknown): string {
  if (error instanceof Error && error.message === STALE_PINS_LABELS.unsaved)
    return STALE_PINS_LABELS.unsaved;
  if (!isManagedApiError(error)) return STALE_PINS_LABELS.failed;
  if (
    error.status === 412 ||
    (error.status === 409 && error.code === "conflict")
  )
    return STALE_PINS_LABELS.conflict;
  return STALE_PINS_LABELS.failed;
}

/**
 * Update pins: save the head revision's exact text as a new head of `document`, then show it in
 * the editor (as a newer head from elsewhere). The editor's own pending edits stop it. The
 * editor's ETag and head are used when it holds this document, else the server's current ones;
 * the review base is the editor's (`reviewBase`), as its own saves send it.
 */
export async function updatePins(
  document: Pick<ManagedDocument, "id">,
  deps: { client: () => ManagedClient; editing: () => ManagedEditing },
): Promise<void> {
  const editing = deps.editing();
  if (await editing.settle()) throw new Error(STALE_PINS_LABELS.unsaved);
  const held = editing.store.get();
  let loaded: EditingLoaded;
  if (held.documentId === document.id && held.loaded) loaded = held.loaded;
  else {
    const current = await deps.client().getDocument(document.id);
    loaded = {
      document: current.value,
      etag: current.etag,
      head: await deps
        .client()
        .getRevision(document.id, current.value.headRevisionId),
    };
  }
  // The editor's own review base, so the new revision of a published document can be proposed
  // against its current publication (proposal_submit's expectedPublicationId).
  const base = editing.reviewBase(loaded.document);
  const saved = await deps.client().saveRevision(
    document.id,
    {
      expectedRevisionId: loaded.head.id,
      yaml: loaded.head.yaml,
      schemaVersion: DOCUMENT_SCHEMA_VERSION,
      summary: STALE_PINS_LABELS.summary,
      ...(base !== undefined ? { reviewBasePublicationId: base } : {}),
    },
    loaded.etag,
  );
  if (editing.store.get().documentId === document.id)
    editing.open({
      document: { ...loaded.document, headRevisionId: saved.value.id },
      etag: saved.etag,
      head: saved.value,
    });
}

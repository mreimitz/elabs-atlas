/**
 * "Copy to Personal" ("Make a copy" inside Personal) in the managed document menus. A private copy of a published document lands in
 * the caller's Personal root and opens at once. Every hosted server mounts
 * `POST /api/v1/copies` (DG-109); an old server answers 401 or 503, which reads as "not
 * available on this server", and a 404 means the source is no longer readable.
 */
import { toast } from "@elabs-ai/components-ui";
import { navigate } from "../routes/use-hash";
import { openDoc } from "../shell/mode-store";
import { managedPath } from "../state/managed-path";
import { isManagedApiError, managedErrorMessage } from "./client";
import type { ManagedDocument } from "./guards";
import type { AtlasSession, ManagedSession } from "./session-api";
import {
  COPY_ROWS_LABELS,
  copyAsksRows,
  copyWithRows,
  type CopyRows,
} from "./copy-rows";
import { allDocuments } from "./library-collections";
import { offered } from "./session";
import { managedClient, managedNavActions } from "./store";
import { designNameAfter } from "./move-design-toast";
import { forgetRecent } from "./recent-store";
import { COPY_UNDO_LABELS, copyUndoAction } from "./trash-design-toast";
import { undoNavigatesTo } from "./copy-undo-route";

export const COPY_LABELS = {
  /** Inside the person's own Personal area (DG-315). */
  menu: "Make a copy",
  /** Everywhere else: the copy lands in Personal (DG-315). */
  toPersonal: "Copy to Personal",
  unavailable: "Copying is not available on this server.",
  gone: "This document is no longer available to copy.",
  failed: "Atlas could not make a copy",
  made: (title: string) => COPY_UNDO_LABELS.made([title]),
  /** Where the copy sits, under its "Copy made" notice (its one action is Undo, DG-611). */
  madeWhere: "It is private and sits in your Personal area.",
  /** DG-315: a reader's copy, made because they started to edit or suggest a change. */
  readerCopy: "This is your copy in Personal. Suggest your changes when ready.",
  /**
   * DG-611 (RS-50 §5): a copy that follows its folder draws with its new folder's design system;
   * when that is another one, the "Copy made" notice names it.
   */
  uses: (name: string) => `The copy uses ${name}.`,
} as const;

/** One "Copy made" notice per copy: the design note replaces it under this id. */
export const COPY_TOAST_ID = "copy-result";

/**
 * DG-315: the copy entry's words. Inside the person's own Personal area it stays "Make a copy";
 * anywhere else the copy lands in Personal, so it says so ("Copy to Personal"). `inPersonal` is
 * the one Personal check (`inPersonalFolder`).
 */
export function copyMenuLabel(inPersonal: boolean): string {
  return inPersonal ? COPY_LABELS.menu : COPY_LABELS.toPersonal;
}

/** How a copy opens (DG-315). */
export interface CopyOpening {
  /** Open the copy in edit mode: the person asked to edit (the Edit choice, a reader's Edit). */
  edit?: boolean;
  /** A reader's copy for a change to suggest: its notice says so (`COPY_LABELS.readerCopy`). */
  suggest?: boolean;
}

/**
 * What a copy is made of: a document's publication, or (DG-542) a whiteboard itself, when its
 * `id` and `kind` are known.
 */
export type CopySource = Pick<ManagedDocument, "publicationId" | "title"> &
  Partial<Pick<ManagedDocument, "id" | "kind" | "folderId">>;

/** DG-542: a whiteboard gets a copy of its own, of the version its copier reads. */
function ownCopy(
  document: CopySource,
): document is CopySource & { id: string } {
  return document.kind === "whiteboard" && typeof document.id === "string";
}

/**
 * Whether the menu offers a copy: a session that may copy, and a published document or
 * (DG-542) a whiteboard, which is copied as its copier reads it. Not a workbook (DG-588): its
 * tables are documents of their own, which a copy does not take along yet.
 */
export function canMakeCopy(
  session: ManagedSession | null,
  document: Pick<ManagedDocument, "publicationId"> &
    Partial<Pick<ManagedDocument, "id" | "kind">>,
): boolean {
  return (
    document.kind !== "workbook" &&
    (document.publicationId !== null || ownCopy({ ...document, title: "" })) &&
    offered(session, "copy.create")
  );
}

type DocsByFolder = Parameters<typeof allDocuments>[0];

/**
 * The published document behind a hosted template's "Create from template": the loaded
 * document with this ID, when it has a publication and the session may copy. An unpublished
 * draft, an unloaded document or a session without `copy.create` gives `null` (no action).
 */
export function templateCopySource(
  session: AtlasSession | null,
  documents: DocsByFolder,
  documentId: string,
): Pick<ManagedDocument, "publicationId" | "title"> | null {
  if (!session) return null;
  const document = allDocuments(documents).find((d) => d.id === documentId);
  return document &&
    document.publicationId !== null &&
    canMakeCopy(session, document)
    ? document
    : null;
}

/** Server answers that mean "this server has no copy route" (an old server refuses with 401). */
export function copyUnavailable(error: unknown): boolean {
  return isManagedApiError(error) && [401, 503].includes(error.status);
}

/** The route exists: its source document or publication is no longer readable (404). */
export function copySourceGone(error: unknown): boolean {
  return isManagedApiError(error) && error.status === 404;
}

/**
 * DG-591: the words for the server's refusal to take a table's rows out (`rows-copy-not-allowed`,
 * the copy and the template alike), or null for any other error.
 */
export function rowsRefusal(error: unknown, words: string): string | null {
  return isManagedApiError(error) && error.code === "rows-copy-not-allowed"
    ? words
    : null;
}

/**
 * Make the copy and open it. A whiteboard's plain copy (DG-542) is its own, tied to nothing; a
 * copy to edit or to suggest a change from stays a copy of the publication, which a proposal
 * goes back to.
 */
export async function makeCopy(
  document: CopySource,
  opening: CopyOpening = {},
): Promise<boolean> {
  const own = !opening.edit && !opening.suggest && ownCopy(document);
  const publicationId = document.publicationId;
  if (!own && publicationId === null) return false;
  const published = (sourcePublicationId: string, rows?: CopyRows) =>
    managedClient()
      .createCopy({
        sourcePublicationId,
        ...(rows === undefined ? {} : { rows }),
      })
      .then((made) => ({
        documentId: made.documentId,
        title: `${document.title} (copy)`,
      }));
  try {
    // DG-584: a table's copy asks first, and cancelling sends nothing. No other kind sends `rows`.
    const copy =
      own || publicationId === null
        ? await managedClient()
            .copyWhiteboard(String(document.id))
            .then((made) => ({ documentId: made.id, title: made.title }))
        : copyAsksRows(document.kind)
          ? await copyWithRows(
              document.title,
              (rows) => published(publicationId, rows),
              (error) => rowsRefusal(error, COPY_ROWS_LABELS.notAllowed),
            )
          : await published(publicationId);
    if (copy === null) return false;
    void managedNavActions.refreshAll();
    const open = () =>
      navigate({ kind: "managed", view: "document", id: copy.documentId });
    // DG-315: asked for to edit, the copy opens in edit mode (in Personal: nothing asks first).
    if (opening.edit || opening.suggest)
      openDoc(managedPath(copy.documentId), { mode: "edit" });
    else open();
    if (opening.suggest)
      toast.success(COPY_LABELS.readerCopy, {
        description: COPY_LABELS.made(copy.title),
      });
    else {
      // DG-611: the notice counts the copies and its one action is Undo, which moves them to the
      // Trash (the copy is already open, so Undo replaces the former Open copy action).
      const undo = copyUndoAction({
        client: managedClient,
        documentIds: [copy.documentId],
        trashed: (moved) => {
          for (const { id, folderId } of moved) {
            managedNavActions.forgetDocument(id);
            forgetRecent(id);
            managedNavActions.refreshFolder(folderId);
          }
          // Only a person still on the copy's page is taken back: one who has moved on stays.
          if (
            !undoNavigatesTo(
              typeof window === "undefined" ? "" : window.location.hash,
              copy.documentId,
            )
          )
            return;
          if (typeof document.id === "string")
            navigate({ kind: "managed", view: "document", id: document.id });
          else navigate({ kind: "home" });
        },
        show: (message) => toast.success(message, { id: COPY_TOAST_ID }),
        showError: (message, description) =>
          toast.error(message, { id: COPY_TOAST_ID, description }),
        errorMessage: managedErrorMessage,
      });
      const notice = (description: string) =>
        toast.success(COPY_UNDO_LABELS.made([copy.title]), {
          id: COPY_TOAST_ID,
          description,
          action: undo,
        });
      notice(COPY_LABELS.madeWhere);
      // DG-611: a copy that follows its folder and now draws with another design system says so.
      // A failed read only means no note.
      if (document.folderId)
        void designNameAfter({
          client: managedClient,
          documentId: copy.documentId,
          fromFolderId: document.folderId,
        }).then(
          (name) => {
            if (name)
              notice(`${COPY_LABELS.madeWhere} ${COPY_LABELS.uses(name)}`);
          },
          () => {},
        );
    }
    return true;
  } catch (error) {
    if (copyUnavailable(error)) toast.error(COPY_LABELS.unavailable);
    else if (copySourceGone(error)) toast.error(COPY_LABELS.gone);
    else
      toast.error(COPY_LABELS.failed, {
        description: managedErrorMessage(error),
      });
    return false;
  }
}

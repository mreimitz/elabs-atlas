/**
 * DG-145 step 5: promoting an attached image, as pure logic over small hosts. The sentences for a
 * refusal (never the server's own text, which could name the picture), one idempotency key per
 * submission (a retry of the same input reuses it, a changed input gets a new one), the call, and
 * the one undoable edit that rewrites the document's `asset:<id>` destinations to `ws/<id>`.
 * `image-promote-dialog.tsx` supplies the dialog; the tests supply fakes.
 */
import {
  isManagedApiError,
  managedCodeMessage,
  managedErrorMessage,
  type PromoteImageInput,
  type Tagged,
} from "../client";
import type { ManagedDocument } from "../guards";
import { promoteEdits } from "./image-inspector";

export const PROMOTE_LABELS = {
  action: "Promote to Image asset",
  heading: "Image",
  alt: "Alt text",
  open: "Open",
  restricted: "restricted",
  unresolved: "Not resolved yet",
  overBudget: "Over the size limit",
  dialogTitle: "Promote to Image asset",
  dialogDescription:
    "Keep this picture as a reusable Image asset in a library folder. The document will use the Image asset from now on.",
  folder: "Folder",
  title: "Title",
  altText: "Alt text",
  caption: "Caption (optional)",
  credit: "Credit (optional)",
  submit: "Promote",
  working: "Promoting…",
  cancel: "Cancel",
  noFolders: "There is no folder to promote the image into.",
  personal: "Personal",
  shared: "Shared with me",
  notFound: "This image can't be promoted into that folder from here.",
  folderRefused: "Image assets can't be kept in that folder. Choose another.",
  tooLong:
    "The title, alt text, caption and credit together are too long. Shorten them and try again.",
} as const;

/** Atlas's sentence for a refused promote; never the server's own wording. */
export function promoteFailureMessage(error: unknown): string {
  if (isManagedApiError(error)) {
    if (error.status === 404 || error.code === "not-found")
      return PROMOTE_LABELS.notFound;
    if (error.status === 413 || error.code === "request-too-large")
      return PROMOTE_LABELS.tooLong;
    if (error.status === 400 || error.code === "invalid-request")
      return PROMOTE_LABELS.folderRefused;
    // Other 4xx text may name the picture: only the generic sentence for the code.
    return managedCodeMessage(error.code);
  }
  return managedErrorMessage(error);
}

type PromoteFields = Omit<PromoteImageInput, "assetId">;

function fingerprint(documentId: string, input: PromoteImageInput): string {
  return JSON.stringify([
    documentId,
    input.assetId,
    input.folderId,
    input.title,
    input.alt ?? null,
    input.caption ?? null,
    input.credit ?? null,
  ]);
}

/**
 * One idempotency key per submission: the same input again (a retry after a failure) sends the
 * same key; another input, or a settled promote, gets a new one. `newKey` is
 * `crypto.randomUUID()` in the app.
 */
export function createPromoteKeys(newKey: () => string) {
  let last: { print: string; key: string } | null = null;
  return {
    keyFor(documentId: string, input: PromoteImageInput): string {
      const print = fingerprint(documentId, input);
      if (!last || last.print !== print) last = { print, key: newKey() };
      return last.key;
    },
    /** A promote went through: the next submission is a new one. */
    settle() {
      last = null;
    },
  };
}
export type PromoteKeys = ReturnType<typeof createPromoteKeys>;

/** What `promote` needs of the managed client. */
export interface PromoteClient {
  promoteImage(
    documentId: string,
    input: PromoteImageInput,
    idempotencyKey: string,
  ): Promise<Tagged<ManagedDocument>>;
}

/** The input as the person filled it: blank optional fields are left out. */
export function promoteInput(
  assetId: string,
  fields: {
    folderId: string;
    title: string;
    alt: string;
    caption: string;
    credit: string;
  },
): PromoteImageInput {
  const out: PromoteImageInput & PromoteFields = {
    assetId,
    folderId: fields.folderId,
    title: fields.title.trim(),
  };
  if (fields.alt.trim()) out.alt = fields.alt.trim();
  if (fields.caption.trim()) out.caption = fields.caption.trim();
  if (fields.credit.trim()) out.credit = fields.credit.trim();
  return out;
}

/** Sends one promote under the submission's key; resolves to the new Image asset document. */
export async function promote(
  client: PromoteClient,
  keys: PromoteKeys,
  documentId: string,
  input: PromoteImageInput,
): Promise<ManagedDocument> {
  const { value } = await client.promoteImage(
    documentId,
    input,
    keys.keyFor(documentId, input),
  );
  keys.settle();
  return value;
}

/** The slice of Monaco's editor the rewrite uses. */
export interface RewriteEditor {
  getModel(): {
    getValue(): string;
    getPositionAt(offset: number): { lineNumber: number; column: number };
  } | null;
  pushUndoStop(): boolean;
  executeEdits(
    source: string,
    edits: {
      range: {
        startLineNumber: number;
        startColumn: number;
        endLineNumber: number;
        endColumn: number;
      };
      text: string;
    }[],
  ): boolean;
}

const SOURCE = "atlas-image-promote";

/**
 * Rewrites every `asset:<assetId>` destination of a Markdown image in the editor's current text
 * to `ws/<imageDocumentId>`, as one undo step (the edits sit between two undo stops). Returns the
 * number of destinations changed; the text store, autosave and preview see an ordinary edit.
 */
export function rewriteAttachedImage(
  editor: RewriteEditor,
  assetId: string,
  imageDocumentId: string,
): number {
  const model = editor.getModel();
  if (!model) return 0;
  const edits = promoteEdits(model.getValue(), assetId, imageDocumentId);
  if (edits.length === 0) return 0;
  editor.pushUndoStop();
  editor.executeEdits(
    SOURCE,
    edits.map((edit) => {
      const from = model.getPositionAt(edit.start);
      const to = model.getPositionAt(edit.end);
      return {
        range: {
          startLineNumber: from.lineNumber,
          startColumn: from.column,
          endLineNumber: to.lineNumber,
          endColumn: to.column,
        },
        text: edit.text,
      };
    }),
  );
  editor.pushUndoStop();
  return edits.length;
}

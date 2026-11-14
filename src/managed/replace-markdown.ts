/**
 * DG-201 "Replace from Markdown…" in a document's title menu (where a diagram has Replace
 * content…): one picked `.md` file's exact text becomes the document's new revision, through
 * the save the editor uses (the document's ETag and its head as the expected revision). Nothing
 * in the text is rewritten: relative links stay as they are, no heading gets an id. The editor's
 * own pending edits are saved first; edits that cannot be saved stop it. The current text stays
 * in history. The words are `REPLACE_MARKDOWN_LABELS`.
 */
import type { ManagedClient } from "./client";
import {
  DOCUMENT_SCHEMA_VERSION,
  maxSourceBytes,
  type EditingLoaded,
  type ManagedEditing,
} from "./editing/managed-editing";
import type { ManagedDocument } from "./guards";
import { REPLACE_MARKDOWN_LABELS as L } from "./markdown-import";

/** The `accept` list of the picker: Markdown files. */
export const MARKDOWN_ACCEPT = ".md,.markdown,text/markdown";

/** The picked file's text, exactly; refuses a file too large for a document or not UTF-8. */
export async function readMarkdownFile(
  file: Pick<File, "name" | "size" | "arrayBuffer">,
): Promise<string> {
  const limit = maxSourceBytes("doc");
  if (file.size > limit) throw new Error(L.tooLarge);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > limit) throw new Error(L.tooLarge);
  try {
    // `ignoreBOM`: a byte order mark is part of the exact text, as the editor keeps it.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    throw new Error(L.notUtf8(file.name));
  }
}

/** One picked Markdown file; null when cancelled. */
export function pickMarkdownFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = MARKDOWN_ACCEPT;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

/**
 * What a confirmed Replace from Markdown does: save the file's text as a new head revision of
 * `document`, then show it in the editor (one undo step, as a newer head from elsewhere). The
 * editor's ETag and head are used when it holds this document, else the server's current ones.
 */
export function replaceFromMarkdownApply(
  document: Pick<ManagedDocument, "id">,
  file: Pick<File, "name" | "size" | "arrayBuffer">,
  deps: { client: () => ManagedClient; editing: () => ManagedEditing },
): () => Promise<void> {
  return async () => {
    const text = await readMarkdownFile(file);
    const editing = deps.editing();
    if (await editing.settle()) throw new Error(L.unsaved);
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
    const saved = await deps.client().saveRevision(
      document.id,
      {
        expectedRevisionId: loaded.head.id,
        yaml: text,
        schemaVersion: DOCUMENT_SCHEMA_VERSION,
        summary: L.summary(file.name),
      },
      loaded.etag,
    );
    if (editing.store.get().documentId === document.id)
      editing.open({
        document: { ...loaded.document, headRevisionId: saved.value.id },
        etag: saved.etag,
        head: saved.value,
      });
  };
}

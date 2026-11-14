/**
 * What a document rename changes on screen besides the sidebar row: the open tab's label, the
 * Home's recent list, the editor's own copy of the document (so its next save carries the new
 * ETag) and the document page that is showing it. The YAML title is never touched.
 */
import { managedPath } from "../state/managed-path";
import {
  externalDocumentStore,
  updateExternalDocument,
} from "../state/external-documents";
import type { ManagedDocument } from "./guards";
import { noteManagedTitle } from "./recent";
import { managedEditing } from "./editing/use-managed-editing";

type RenameListener = (document: ManagedDocument, etag: string) => void;
const listeners = new Set<RenameListener>();

/** The document page listens so its header and breadcrumb show the new name at once. */
export function onManagedDocumentRenamed(listener: RenameListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function applyManagedDocumentRename(
  document: ManagedDocument,
  etag: string,
): void {
  noteManagedTitle(document);
  const path = managedPath(document.id);
  if (externalDocumentStore.get().documents[path])
    updateExternalDocument(path, { title: document.title });
  managedEditing().renamed(document, etag);
  for (const listener of [...listeners]) listener(document, etag);
}

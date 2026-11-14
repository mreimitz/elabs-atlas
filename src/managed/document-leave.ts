/**
 * What leaving a managed document's page closes (DG-153): the top bar stops showing it, and a
 * Suggest changes (Publish) or Publish to Public dialog opened for it closes. Those dialogs live in
 * the shell's one action host, which outlives the page, and propose this document's head; they
 * must never stay open over another page.
 */
import { managedDocumentId } from "../state/managed-path";
import { closeActionFor } from "./action-host";
import { managedDocumentActions } from "./document-store";

/** The document page for `path` is going away (another document, Home, or a closed tab). */
export function leaveManagedDocument(path: string): void {
  managedDocumentActions.clear(path);
  const id = managedDocumentId(path);
  if (id) closeActionFor(id);
}

import { parseRoute } from "../routes/use-hash";
import { managedPath } from "../state/managed-path";

/**
 * DG-611 (N1): whether a copy's Undo, once the copy is in the Trash, takes the person back to
 * the source. Only while the copy's own page is shown (`hash` is the location's hash): a person
 * who has moved on to another document or page stays where they are.
 */
export function undoNavigatesTo(hash: string, copyDocumentId: string): boolean {
  const route = parseRoute(hash);
  return route.kind === "doc" && route.path === managedPath(copyDocumentId);
}

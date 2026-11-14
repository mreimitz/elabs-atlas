import { snapshot } from "../snapshot";
import { isManagedPath } from "../../state/managed-path";
const files = new Map(
  Object.entries(snapshot.documents).map(([path, text]) => [
    path,
    { text, mtime: 1 },
  ]),
);
export const currentComponentFiles = () => files;
export const componentFilesRevision = () => 0;
export const putComponentFiles = () => {
  throw new Error("Published references are read-only.");
};
export const dropComponentFile = putComponentFiles;
export const clearComponentFiles = putComponentFiles;
/**
 * DG-110 step 5's seam: a published file opens a component's diagram from its own snapshot.
 * A hosted document's export carries no hosted document to open, so it offers none (as before).
 */
export const componentDocumentPath = (
  componentPath: string,
  shownPath: string | null | undefined,
): string | null => (isManagedPath(shownPath) ? null : componentPath);

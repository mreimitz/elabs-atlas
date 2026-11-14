import type { ComponentFile, ComponentFiles } from "../spec/compose/resolver";
import { isManagedPath, managedPath } from "./managed-path";
let files: ComponentFiles = new Map();
let revision = 0;
export const currentComponentFiles = (): ComponentFiles => files;
export const componentFilesRevision = (): number => revision;
export function putComponentFiles(next: ComponentFiles): void {
  files = new Map(next);
}
/** Invalidate in-flight reads as well as previously published data. */
export function dropComponentFile(path: string): void {
  revision += 1;
  const next = new Map(files);
  next.delete(path);
  files = next;
}
export function clearComponentFiles(): void {
  revision += 1;
  files = new Map();
}

/**
 * DG-110 step 5: a hosted component's own document, as the render snapshot names it
 * (`ComponentSource` in `managed/guards.ts`; `snapshotComponentFiles` keeps it on the file entry).
 * The server names it only when the reader may read that document.
 */
export interface ComponentFileSource {
  readonly documentId: string;
}

/** The document a hosted component file entry names, else `null`. */
export function componentFileSource(
  file: ComponentFile | undefined,
): ComponentFileSource | null {
  if (!file || !("source" in file)) return null;
  const source = file.source as Partial<ComponentFileSource> | undefined;
  return typeof source?.documentId === "string"
    ? { documentId: source.documentId }
    : null;
}

/**
 * The page "Open diagram" opens for a reused component shown in the document at `shownPath`.
 * Locally that is the component's workspace file. In a hosted document it is the component's
 * own hosted document (`#m/doc/<id>`), known only when the shown snapshot named its source;
 * without one there is nothing the reader may open, so the action is not offered (`null`).
 */
export function componentDocumentPath(
  componentPath: string,
  shownPath: string | null | undefined,
): string | null {
  if (!isManagedPath(shownPath)) return componentPath;
  const source = componentFileSource(files.get(componentPath));
  return source ? managedPath(source.documentId) : null;
}

/**
 * A managed (server) document's identity in the shared text store, the mode store and the tab
 * strip: a reserved path that is never a workspace file path, so no local file API ever
 * receives it. `#m/doc/<uuid>` parses to a document route with this path (`routes/use-hash.ts`).
 * React-free and dependency-free: routes, stores and the managed modules all import it.
 */
export const MANAGED_PATH_PREFIX = "atlas:managed:";

export function managedPath(documentId: string): string {
  return `${MANAGED_PATH_PREFIX}${documentId}`;
}

export function isManagedPath(path: string | null | undefined): boolean {
  return typeof path === "string" && path.startsWith(MANAGED_PATH_PREFIX);
}

/** The document id a managed path names, else `null`. */
export function managedDocumentId(
  path: string | null | undefined,
): string | null {
  return path && isManagedPath(path)
    ? path.slice(MANAGED_PATH_PREFIX.length)
    : null;
}

/**
 * Who may edit the catalog, and when the client re-reads it. Pure rules, no React and no
 * network, so they are unit tested on their own.
 *
 * Reads are for every session, writes for a platform administrator and (DG-299) per file for the owner or
 * co-owner of the Catalog folder holding it, which the server reports as each file's `editable`
 * (the server enforces the same rule with 403; hiding the actions here is a courtesy, not the
 * control).
 */
import type { AtlasSession } from "../managed/session-api";

/**
 * `null` = the session could not be loaded (DG-113): nothing is offered, as every write would be
 * refused.
 */
export function catalogEditable(session: AtlasSession | null): boolean {
  if (session === null) return false;
  return session.deploymentRole === "platform-administrator";
}

/**
 * The catalog revision is polled (shared 30 s cadence, DG-338): only once a session exists
 * (DG-113), while the tab is visible.
 */
export function shouldPollCatalog(input: {
  signedIn: boolean;
  visibility: "visible" | "hidden" | "prerender" | string;
}): boolean {
  return input.signedIn && input.visibility === "visible";
}

/** Reload only when the server's revision differs from the one on screen. */
export function catalogRevisionChanged(current: string, next: string): boolean {
  return current !== next;
}

/** The poll's cheap probe: `known` is the last probed revision (null before the first probe). */
export function catalogProbeNeedsLoad(known: string | null, probed: string): boolean {
  return known === null || known !== probed;
}

/** The entry editor's dialog sentences: the catalog is not files, so they name none. */
export const CATALOG_EDITOR_TEXTS = {
  description: "Saved to the catalog; comments and order are kept.",
  deleteDescription:
    "The entry is removed from the catalog. Diagrams that reference it keep their text but lose the catalog match.",
} as const;

/**
 * DG-129: which catalog the catalog page shows. "public" is the published Public catalog
 * (the default); "mine" is the person's own view: Public, the catalog files shared with them, and
 * their own Personal catalog files on top.
 */
export type CatalogScope = "public" | "mine";

/** DG-129: the catalog file behind one (role, vendor) slot of the view. */
export interface CatalogFile {
  role: "vendor" | "parts" | "hierarchy";
  vendor: string | null;
  documentId: string;
  /** The published version; null for a file never published (an own or shared draft). */
  publicationId: string | null;
  title: string | null;
  /** "public": the Public catalog; "shared": shared with the person; "own": their own file. */
  origin: "public" | "shared" | "own";
  /**
   * DG-299: whether this person may change the file in the view it is listed in:
   * in the Public view an administrator, or an owner of the Catalog folder holding it.
   */
  editable?: boolean;
}

/** The query naming the scope: only the Mine view names one. */
export function catalogScopeQuery(scope: CatalogScope): string {
  return scope === "mine" ? "?scope=mine" : "";
}

/** The catalog file an entry is written in: the vendor's parts file for a part, else its icons file. */
export function catalogFileOf(
  files: readonly CatalogFile[],
  entry: { vendor: string; part?: unknown },
): CatalogFile | undefined {
  const role = entry.part ? "parts" : "vendor";
  return files.find((file) => file.role === role && file.vendor === entry.vendor);
}

/**
 * Whether an entry's Edit and Delete are offered. Without a session (DG-113: it could not be
 * loaded) never; the Public view offers them to an administrator (`editable`) and, DG-299, for an
 * entry whose file the server marks `editable` (the owner of the Catalog folder holding it); the
 * Mine view only for an entry of the person's own file, as the server refuses any other there
 * (409).
 */
export function catalogEntryEditable(input: {
  signedIn: boolean;
  editable: boolean;
  scope: CatalogScope;
  file: CatalogFile | undefined;
}): boolean {
  if (!input.signedIn) return false;
  if (input.scope === "public") return input.editable || input.file?.editable === true;
  return input.file?.origin === "own";
}

/**
 * DG-218, DG-299: whether the person moderates the comments on an entry's catalog file: their own
 * file, or with a session an administrator or a file the server marks `editable` for them.
 */
export function catalogCommentsModerated(input: {
  managed: boolean;
  administrator: boolean;
  file: CatalogFile | undefined;
}): boolean {
  return (
    input.file?.origin === "own" ||
    (input.managed && (input.administrator || input.file?.editable === true))
  );
}

/**
 * Whether "New folder" is offered: never without a session (DG-113), in the Mine view only with a
 * folder tree of one's own.
 */
export function catalogFoldersEditable(input: {
  signedIn: boolean;
  editable: boolean;
  scope: CatalogScope;
  files: readonly CatalogFile[];
}): boolean {
  if (!input.signedIn) return false;
  if (input.scope === "public") return input.editable;
  return input.files.some((file) => file.role === "hierarchy" && file.origin === "own");
}

/**
 * The published catalog file "Clone to Personal" copies, or null when it is not offered: only in
 * the hosted Mine view, for an entry whose file is not already the person's own and has a
 * published version.
 */
export function catalogCloneSource(input: {
  hosted: boolean;
  scope: CatalogScope;
  file: CatalogFile | undefined;
}): string | null {
  if (!input.hosted || input.scope !== "mine" || !input.file) return null;
  return input.file.origin === "own" ? null : input.file.publicationId;
}

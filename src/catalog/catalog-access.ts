/**
 * Who may edit the catalog, and when a hosted client re-reads it. Pure rules, no React and no
 * network, so they are unit tested on their own.
 *
 * Local mode: the person owns the checkout, so editing is always offered. Hosted mode: reads are
 * for every session, writes for a platform administrator and (DG-299) per file for the owner or
 * co-owner of the Catalog folder holding it, which the server reports as each file's `editable`
 * (the server enforces the same rule with 403; hiding the actions here is a courtesy, not the
 * control).
 */
import type { AtlasSession } from "../workspace/client";

/** `null` = no session known (no gate, or the probe failed): the local behaviour. */
export function catalogEditable(session: AtlasSession | null): boolean {
  if (session === null || session.version !== 2) return true;
  return session.deploymentRole === "platform-administrator";
}

/**
 * Hosted hosts have no change events, so the catalog revision is polled (shared 30 s cadence,
 * DG-338): only on a hosted host, while the tab is visible.
 */
export function shouldPollCatalog(input: {
  hosted: boolean;
  visibility: "visible" | "hidden" | "prerender" | string;
}): boolean {
  return input.hosted && input.visibility === "visible";
}

/** Reload only when the server's revision differs from the one on screen. */
export function catalogRevisionChanged(current: string, next: string): boolean {
  return current !== next;
}

/** The poll's cheap probe: `known` is the last probed revision (null before the first probe). */
export function catalogProbeNeedsLoad(known: string | null, probed: string): boolean {
  return known === null || known !== probed;
}

/** The entry editor's dialog sentences: the hosted catalog is not files, so it names none. */
export function catalogEditorTexts(
  file: string,
  hosted: boolean,
): { description: string; deleteDescription: string } {
  const after = "Diagrams that reference it keep their text but lose the catalog match.";
  return hosted
    ? {
        description: "Saved to the catalog; comments and order are kept.",
        deleteDescription: `The entry is removed from the catalog. ${after}`,
      }
    : {
        description: `Changes are written to ${file}; comments and order in the file are kept.`,
        deleteDescription: `The entry is removed from ${file}. ${after}`,
      };
}

/**
 * DG-129: which catalog the hosted catalog page shows. "public" is the published Public catalog
 * (the default); "mine" is the person's own view: Public, the catalog files shared with them, and
 * their own Personal catalog files on top.
 */
export type CatalogScope = "public" | "mine";

/** DG-129: the catalog file behind one (role, vendor) slot of the hosted view. */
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
   * DG-299: whether this person may change the file in the view it is listed in (hosted only):
   * in the Public view an administrator, or an owner of the Catalog folder holding it.
   */
  editable?: boolean;
}

/** The query naming the scope: only a hosted Mine view names one (local mode has no scope). */
export function catalogScopeQuery(scope: CatalogScope, hosted: boolean): string {
  return hosted && scope === "mine" ? "?scope=mine" : "";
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
 * Whether an entry's Edit and Delete are offered. Local mode follows `editable`
 * (`catalogEditable`); the hosted Public view offers them to an administrator (`editable`) and,
 * DG-299, for an entry whose file the server marks `editable` (the owner of the Catalog folder
 * holding it); the hosted Mine view only for an entry of the person's own file, as the server
 * refuses any other there (409).
 */
export function catalogEntryEditable(input: {
  hosted: boolean;
  editable: boolean;
  scope: CatalogScope;
  file: CatalogFile | undefined;
}): boolean {
  if (!input.hosted) return input.editable;
  if (input.scope === "public") return input.editable || input.file?.editable === true;
  return input.file?.origin === "own";
}

/**
 * DG-218, DG-299: whether the person moderates the comments on an entry's catalog file: their own
 * file, or in hosted mode an administrator or a file the server marks `editable` for them.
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

/** Whether "New folder" is offered: in the hosted Mine view only with a folder tree of one's own. */
export function catalogFoldersEditable(input: {
  hosted: boolean;
  editable: boolean;
  scope: CatalogScope;
  files: readonly CatalogFile[];
}): boolean {
  if (!input.hosted || input.scope === "public") return input.editable;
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

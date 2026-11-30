import { useGateSession } from "../shell/sign-in-screen";
import {
  catalogEditable,
  catalogEntryEditable,
  catalogFileOf,
  catalogFoldersEditable,
} from "./catalog-access";
import { useCatalog, type CatalogEntry } from "./catalog-service";

/**
 * Whether this session is offered the catalog's administrator-only writes: an image upload, a new
 * item from a picture, the catalog's folder tree and a new catalog file. A new catalog file and
 * the folder tree live in the Catalog root, which only administrators own (DG-299: owners recorded
 * on a fixed folder count for nothing), so a Catalog subfolder's owner is not offered them; the
 * server refuses them with 403 `forbidden`.
 */
export function useCatalogAdministrator(): boolean {
  return catalogEditable(useGateSession());
}

/**
 * DG-129: whether `entry`'s Edit and Delete are offered in the catalog view on screen (DG-113:
 * never without a session). DG-299: in the Public view per entry, by its file's `editable` (an administrator edits every one).
 */
export function useCatalogEntryEditable(entry: CatalogEntry | undefined): boolean {
  const session = useGateSession();
  const editable = useCatalogAdministrator();
  const { scope, files } = useCatalog();
  if (!entry) return false;
  return catalogEntryEditable({
    signedIn: session !== null,
    editable,
    scope,
    file: catalogFileOf(files, entry),
  });
}

/**
 * DG-129: whether "New folder" is offered in the catalog view on screen. In the Public view it
 * writes the folder-tree file in the Catalog root: administrators only (DG-299).
 */
export function useCatalogFoldersEditable(): boolean {
  const session = useGateSession();
  const editable = useCatalogAdministrator();
  const { scope, files } = useCatalog();
  return catalogFoldersEditable({
    signedIn: session !== null,
    editable,
    scope,
    files,
  });
}

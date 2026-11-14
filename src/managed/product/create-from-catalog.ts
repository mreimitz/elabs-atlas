/**
 * DG-259: make a product from a catalog entry (`createProductFromCatalog`) and open its page, as
 * "New product…" opens the product it made (DG-315, `openProfilePage`). Both ways in end here: a catalog entry's "Create
 * product from this entry" (into Public › Products) and the Products folder's "From catalog
 * entry…" (into that folder, after the reference picker). The one toast says what happened
 * (`productFromCatalogNotice`): a refusal names its reason and nothing was made; an answer
 * whose later step failed still opens the product it made.
 *
 * Kept free of `folder-actions.ts` (which imports the action host that calls this).
 */
import { toast } from "@elabs-ai/components-ui";
import { catalogService } from "../../catalog/catalog-service";
import { managedErrorMessage } from "../client";
import type { ManagedFolder } from "../guards";
import { managedClient, managedNavActions } from "../store";
import { openProfilePage } from "../profile/open-created-page";
import {
  PRODUCT_CREATE_LABELS,
  productFromCatalogNotice,
  productFromPickedReference,
} from "./product-create";

/** The references being made into a product: a second click while one runs does nothing. */
const running = new Set<string>();

/**
 * Create the product for `reference` (`catalog/<vendor>/<key>`, or the picker's
 * `catalog/<entry name>`, sent as the entry's vendor/key) in `folder`; resolves `true` when the
 * server made it (even when incomplete), `false` when it refused or another create of the same
 * entry was still running.
 */
export async function createProductFromEntry(
  folder: Pick<ManagedFolder, "id">,
  reference: string,
): Promise<boolean> {
  const catalog = productFromPickedReference(reference, (name) =>
    catalogService.get(name),
  );
  if (running.has(catalog)) return false;
  running.add(catalog);
  const id = toast.loading(PRODUCT_CREATE_LABELS.fromCatalogWorking);
  try {
    const created = await managedClient().createProductFromCatalog({
      parentFolderId: folder.id,
      catalog,
    });
    const notice = productFromCatalogNotice(created);
    const show = notice.tone === "warning" ? toast.warning : toast.success;
    show(notice.title, {
      id,
      ...(notice.description ? { description: notice.description } : {}),
    });
    void managedNavActions.refreshAll();
    // The entry is now bound: its menus stop offering a second product (DG-258 `product`).
    void catalogService.retry();
    openProfilePage(created.documentId);
    return true;
  } catch (error) {
    toast.error(managedErrorMessage(error), { id });
    return false;
  } finally {
    running.delete(catalog);
  }
}

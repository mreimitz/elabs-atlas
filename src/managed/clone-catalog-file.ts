/**
 * DG-129 "Clone to Personal" on a catalog entry in the hosted catalog's Mine view. The server
 * copies the whole published catalog file (`POST /api/v1/copies`) into the person's
 * Personal top (DG-297), where it is their own version of that file; the Mine view then shows
 * it on top and offers Edit. The person stays on the catalog page; the toast opens the file.
 */
import { toast } from "@elabs-ai/components-ui";
import { catalogService } from "../catalog/catalog-service";
import { navigate } from "../routes/use-hash";
import { managedErrorMessage } from "./client";
import { COPY_LABELS, copySourceGone, copyUnavailable } from "./copy-document";
import { managedClient, managedNavActions } from "./store";
import { PUBLISH_COPY } from "../shell/copy";

export const CLONE_LABELS = {
  action: "Clone to Personal",
  made: "Catalog file cloned to your Personal catalog",
  description: `It is private. Edit its entries here; ${PUBLISH_COPY.proposeTitle} sends your changes for review.`,
  open: "Open catalog file",
  failed: "Atlas could not clone the catalog file",
} as const;

/** Copies the catalog file published as `sourcePublicationId`; resolves to whether it did. */
export async function cloneCatalogFile(
  sourcePublicationId: string,
): Promise<boolean> {
  try {
    const copy = await managedClient().createCopy({ sourcePublicationId });
    void managedNavActions.refreshAll();
    await catalogService.retry();
    toast.success(CLONE_LABELS.made, {
      description: CLONE_LABELS.description,
      action: {
        label: CLONE_LABELS.open,
        onClick: () =>
          navigate({ kind: "managed", view: "document", id: copy.documentId }),
      },
    });
    return true;
  } catch (error) {
    if (copyUnavailable(error)) toast.error(COPY_LABELS.unavailable);
    else if (copySourceGone(error)) toast.error(COPY_LABELS.gone);
    else
      toast.error(CLONE_LABELS.failed, {
        description: managedErrorMessage(error),
      });
    return false;
  }
}

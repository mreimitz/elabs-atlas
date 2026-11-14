/**
 * DG-187: "Copy link" of a managed document, shared by every item surface (the title menu, the
 * explorer's and Home's menus, the tree's row menu). The address is the document's own: only
 * people with access can open it, and the toast says so naming the item's kind ("this product").
 */
import { toast } from "@elabs-ai/components-ui";
import { copyLink } from "../io/document-controls";
import { writeBundleAddress } from "./bundle-parts";
import { MANAGED_FILE_LABELS } from "./document-permissions";
import type { DocumentKind } from "./guards";

export async function copyDocumentLink(
  document: {
    id: string;
    title: string;
    kind: DocumentKind;
  },
  /** DG-193: a heading id of the document; the link opens the document at that heading. */
  section?: string,
): Promise<void> {
  const place =
    section === undefined ? null : writeBundleAddress(document.id, { section });
  const url = `${window.location.origin}${window.location.pathname}#m/doc/${document.id}${place === null ? "" : `&${place}`}`;
  try {
    await copyLink(url, document.title);
    toast.success(MANAGED_FILE_LABELS.copied, {
      description: MANAGED_FILE_LABELS.copiedDetail(document.kind),
    });
  } catch {
    toast.error(MANAGED_FILE_LABELS.copyFailed, {
      description: MANAGED_FILE_LABELS.copyFailedDetail,
    });
  }
}

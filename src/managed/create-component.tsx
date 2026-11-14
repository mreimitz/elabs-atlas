/**
 * DG-110 step 2: Catalog's "Create component" in hosted mode. Local mode's button and its Create
 * dialog, prefilled the same way (`componentFromEntry`), starting in Personal/Components (where
 * the folder makes a new document a component, `libraryRoleOf`) and saving through the hosted
 * target (`create-target.ts`): kind `component`, exactly the preview's text, opened for editing.
 * A new document has no publication, so the server lists it as a Draft.
 */
import { lazy, Suspense } from "react";
import type { CatalogEntry } from "../catalog/catalog-entry";
import { CreateComponentButton } from "../components/component-workflow";
import type { CreateDialogProps } from "../home/create-dialog";
import type { AtlasSession } from "../workspace/client";
import { entryProductFolder, useFolderActions } from "./folder-actions";
import { createProductFromEntry } from "./product/create-from-catalog";
import {
  PRODUCT_CREATE_LABELS,
  productFromEntryReference,
} from "./product/product-create";
import { offered, useManagedSession } from "./session";
import { useKnownFolders, useManagedNav } from "./store";

/** Local mode's Create dialog saving to the managed server, loaded when first opened. */
const ManagedCreateDialog = lazy(() => import("./managed-create-dialog"));

function HostedCreateDialog(props: Omit<CreateDialogProps, "target">) {
  return props.open ? (
    <Suspense fallback={null}>
      <ManagedCreateDialog {...props} />
    </Suspense>
  ) : null;
}

/**
 * The folder a hosted "Create component" starts in: the Personal top (DG-297: a component is a
 * kind, any Personal folder takes it), when the session is a managed one that does not refuse
 * `document.create` and the Personal area is loaded. `null` means the action is not offered.
 * The server decides whether the person may write there.
 */
export function hostedComponentFolder(
  session: AtlasSession | null,
  personalRootId: string | null,
): string | null {
  if (!session || session.version !== 2) return null;
  if (!offered(session, "document.create")) return null;
  return personalRootId;
}

/** Catalog's "Create component" in hosted mode, or nothing when it is not offered. */
export function HostedCreateComponentButton({
  entry,
  variant,
}: {
  entry: CatalogEntry;
  variant?: "outline" | "default";
}) {
  const folder = hostedComponentFolder(
    useManagedSession(),
    useManagedNav((s) =>
      s.personal.area?.status === "ready" ? s.personal.area.root.id : null,
    ),
  );
  return folder === null ? null : (
    <CreateComponentButton
      entry={entry}
      variant={variant}
      folder={folder}
      dialog={HostedCreateDialog}
    />
  );
}

/**
 * DG-259: the catalog page's "Create product from this entry", beside Create component: its
 * words and what it runs, or `null` where it is not offered (`entryProductFolder`: a part, an
 * entry a product binds already, or someone who creates no product in Public › Products; and
 * nobody without a hosted session, whose action sets offer nothing). The product is made in
 * Public › Products and opens.
 */
export function useEntryProductAction(entry: CatalogEntry): {
  label: string;
  run: () => void;
} | null {
  const known = useKnownFolders();
  const sets = useFolderActions();
  const folder = entryProductFolder(entry, known, sets);
  if (!folder) return null;
  return {
    label: PRODUCT_CREATE_LABELS.fromEntryMenu,
    run: () =>
      void createProductFromEntry(folder, productFromEntryReference(entry)),
  };
}

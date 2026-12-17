/**
 * DG-547: a theme, story design or document design that belongs to a theme package is proposed
 * with the package, never alone (the server refuses that, `design-package-member`). This module
 * asks which package a person's design draft belongs to and opens that package's draft, so no
 * surface offers a Submit the server refuses.
 *
 * The open page asks (`usePackagedDraft`); its File menu reads the answer (`useKnownPackagedDraft`);
 * a row's menu asks when it is used (`readPackagedDraft`, `action-host.tsx`).
 */
import { useEffect, useSyncExternalStore } from "react";
import { toast } from "@elabs-ai/components-ui";
import { navigate } from "../routes/use-hash";
import { createStore } from "../state/create-store";
import { isAbort, managedErrorMessage, refusalDetail } from "./client";
import type { DesignDraft, ManagedDocument } from "./guards";
import { managedClient } from "./store";

export interface PackagedDraft {
  /** The published package; null while the package is new (DG-548), which then has a draft. */
  packageId: string | null;
  /** The package draft that holds this design's draft; null when the draft is in none. */
  packageDraftId: string | null;
}

/**
 * Whether `document` can be a packaged design's draft: a design that is a copy, or a new one
 * (DG-548: a new package's designs have no published source). A published design is neither.
 */
export function maybePackagedDraft(
  document: Pick<ManagedDocument, "kind" | "lineage" | "publicationId">,
): boolean {
  return (
    (document.lineage !== null || document.publicationId === null) &&
    (document.kind === "theme" ||
      document.kind === "story-template" ||
      document.kind === "document-design")
  );
}

/** The package of design draft `documentId`; null for a design in none, or when it cannot be read. */
export async function readPackagedDraft(
  documentId: string,
  signal?: AbortSignal,
): Promise<PackagedDraft | null> {
  try {
    const { packageId, bump } = await managedClient().getDesignDraftPackage(
      documentId,
      signal,
    );
    const packageDraftId = bump?.packageDraftId ?? null;
    return packageId === null && packageDraftId === null
      ? null
      : { packageId, packageDraftId };
  } catch (error) {
    if (isAbort(error)) throw error;
    return null;
  }
}

interface Known {
  documentId: string | null;
  packaged: PackagedDraft | null;
}
/** The open page's answer: one page is open at a time. */
const known = createStore<Known>({ documentId: null, packaged: null });

/** The open page's package as far as it is known; undefined until the server has answered. */
export function useKnownPackagedDraft(
  documentId: string | null | undefined,
): PackagedDraft | null | undefined {
  const read = () => {
    const state = known.get();
    return documentId && state.documentId === documentId
      ? state.packaged
      : undefined;
  };
  return useSyncExternalStore(known.subscribe, read, read);
}

/** Asks for the open design draft's package. Null at once for a page that cannot be one. */
export function usePackagedDraft(
  document: Pick<
    ManagedDocument,
    "id" | "kind" | "lineage" | "publicationId"
  > | null,
  mayEdit: boolean,
): PackagedDraft | null | undefined {
  const id =
    document && mayEdit && maybePackagedDraft(document) ? document.id : null;
  useEffect(() => {
    if (id === null) return;
    const controller = new AbortController();
    readPackagedDraft(id, controller.signal).then(
      (packaged) => {
        if (!controller.signal.aborted) known.set({ documentId: id, packaged });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [id]);
  const answer = useKnownPackagedDraft(id);
  return id === null ? null : answer;
}

/** Opens the person's draft of the package: the one around the design, else theirs or a new one. */
export async function openPackageDraft(packaged: PackagedDraft): Promise<void> {
  const { packageId } = packaged;
  let id = packaged.packageDraftId;
  if (id === null) {
    if (packageId === null) return;
    try {
      const draft: DesignDraft = await managedClient().createDesignDraft({
        packageId,
      });
      id = draft.packageDraftId ?? draft.id;
    } catch (error) {
      toast.error(refusalDetail(managedErrorMessage(error)));
      return;
    }
  }
  navigate({ kind: "managed", view: "document", id });
}

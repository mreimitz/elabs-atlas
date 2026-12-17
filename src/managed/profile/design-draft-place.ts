/**
 * DG-327 step 1b (owner decision 2026-11-10): which document page is a design draft's, edited
 * with the Design area's editor (`design-draft-page.tsx`). A theme, story design or (DG-328)
 * document design, or (DG-547) a theme package's draft (`package-draft-page.tsx`), in the
 * person's Personal area, shown as itself (not a publication). A
 * published design opened from the Design area keeps its page as it was: the theme's file, the
 * story design's template preview, the document design's file.
 *
 * The document page and the top bar ask the same question, so both answer it here.
 */
import type { DocumentKind } from "../guards";
import { useShownManagedDocument } from "../document-store";
import { inPersonalTree, useManagedNav } from "../store";

/** The kinds whose draft page draws a design editor, or a theme package's designs. */
export function designDraftKind(
  kind: DocumentKind | null | undefined,
): kind is "theme" | "story-template" | "document-design" | "design-package" {
  return (
    kind === "theme" ||
    kind === "story-template" ||
    kind === "document-design" ||
    kind === "design-package"
  );
}

/** Whether a page is a design draft's: its kind, in Personal, not a publication. */
export function isDesignDraftPage({
  kind,
  inPersonal,
  publication,
}: {
  kind: DocumentKind | null | undefined;
  inPersonal: boolean;
  publication: boolean;
}): boolean {
  return designDraftKind(kind) && inPersonal && !publication;
}

/** The top bar's answer for the document shown at `path`. */
export function useDesignDraftPage(path: string | null): boolean {
  const shown = useShownManagedDocument(path);
  const folderId = shown?.document.folderId ?? null;
  const inPersonal = useManagedNav((state) =>
    folderId === null ? false : inPersonalTree(state, folderId),
  );
  return shown
    ? isDesignDraftPage({
        kind: shown.document.kind,
        inPersonal,
        publication: shown.publication !== null,
      })
    : false;
}

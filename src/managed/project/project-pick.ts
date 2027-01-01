/**
 * DG-260: what the reference picker offers for each document field of a project's Form (RS-23
 * §1 key table, §2 server checks). The logo, the gallery, About and Releases must be below the
 * project folder, so their picker is locked to it; products and related documents may be
 * anything the person can read. The server checks every reference again when the file is saved
 * (Releases also needs `kind: release-notes`, which only the server reads).
 */
import { DOCUMENT_KINDS } from "../guards";
import type { PickRequest } from "../profile/use-pick-document";

export type ProjectPickField =
  "image" | "gallery" | "about" | "releases" | "products" | "related";

/** The kinds each field takes. `product` arrives with Products (DG-256); until then it matches nothing. */
export const PROJECT_PICK_KINDS: Readonly<
  Record<ProjectPickField, readonly string[]>
> = {
  image: ["image"],
  gallery: ["image"],
  about: ["doc"],
  releases: ["doc"],
  products: ["product"],
  // DG-320: themes and document designs, like story templates, are design
  // records, not project material; the related picker keeps offering what it
  // offered before them.
  related: DOCUMENT_KINDS.filter(
    (kind) =>
      kind !== "catalog-entry" &&
      kind !== "story-template" &&
      kind !== "theme" &&
      kind !== "document-design" &&
      // DG-547: a theme package is a design record too.
      kind !== "design-package" &&
      // DG-533: the guard list gained the whiteboard; whether a project names one is not
      // decided yet, so the picker offers what it offered before.
      kind !== "whiteboard" &&
      // DG-554: nor a chart, for the same reason.
      kind !== "chart" &&
      // DG-584, DG-587: nor a table or a workbook, for the same reason.
      kind !== "table" &&
      kind !== "workbook" &&
      // DG-590: nor a form, which nothing offers yet.
      kind !== "form",
  ),
};

/** The fields that must name a document below the project folder (RS-23 §2). */
export const BELOW_THE_FOLDER: ReadonlySet<ProjectPickField> = new Set([
  "image",
  "gallery",
  "about",
  "releases",
]);

export const PROJECT_PICK_LABELS = {
  folder: "Project folder",
  image: "Choose a logo",
  gallery: "Choose a picture",
  about: "Choose the About document",
  releases: "Choose the releases document",
  products: "Choose a product",
  related: "Choose a related document",
} as const;

/** The picker request for one field of the project whose folder is `folderId`. */
export function projectPickRequest(
  field: ProjectPickField,
  folderId: string,
): PickRequest {
  return {
    title: PROJECT_PICK_LABELS[field],
    kinds: PROJECT_PICK_KINDS[field],
    ...(BELOW_THE_FOLDER.has(field)
      ? { scope: { folderId, label: PROJECT_PICK_LABELS.folder } }
      : {}),
  };
}

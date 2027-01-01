/**
 * What a managed document's File menu offers and the words for it (DG-153: moved out of
 * `document-chrome.tsx` unchanged, so the tree and the explorer can gate their document menus
 * on the same rules without importing the top bar). No React of its own.
 */
import { canMakeCopy } from "./copy-document";
import type { ManagedDocumentPermissions } from "./document-store";
import type { DocumentKind, ManagedDocument, ManagedRevision } from "./guards";
import { PROPOSAL_LABELS } from "./proposals";
import { TRASH_COPY } from "../shell/copy";
import { publishToPublicOffered } from "./publish-to-public";
import { PUBLISHED_READ_LABELS } from "./published-read";
import { offered } from "./session";
import type { ManagedSession } from "./session-api";

/** The kind as a sentence names it: "this product". */
const KIND_NOUNS: Readonly<Record<DocumentKind, string>> = {
  diagram: "diagram",
  component: "component",
  "catalog-entry": "catalog entry",
  doc: "document",
  image: "image",
  story: "story",
  "story-template": "story template",
  project: "project",
  product: "product",
  theme: "theme",
  "document-design": "document design",
  whiteboard: "whiteboard",
  chart: "chart",
  "design-package": "theme package",
  table: "table",
  workbook: "workbook",
  form: "form",
};

export const MANAGED_FILE_LABELS = {
  importFile: "Import file…",
  /** DG-547: in place of Suggest changes… on a packaged design's draft. */
  openPackage: "Open package draft",
  template: "Template",
  templateHint:
    "A starting point under Public/Templates: edits here change the template for everyone. Use this template makes your own copy.",
  useTemplate: "Use this template",
  importFailed: (name: string) => `Could not open “${name}”`,
  exportYaml: "Export YAML",
  copyLink: "Copy link",
  properties: "Properties…",
  copied: "Link copied",
  copiedDetail: (kind: DocumentKind) =>
    `Only people with access to this ${KIND_NOUNS[kind]} can open it.`,
  copyFailed: "Could not copy the link",
  copyFailedDetail: "The link is in the address bar.",
  access: "Access…",
  history: "Saved versions",
  move: "Move to…",
  /** DG-574: a chart of a document becomes an asset of its folder. */
  toLibrary: "Move to library",
  delete: TRASH_COPY.menu,
  viewOnly: (reason: string) => `View only. ${reason}`,
  unsavedFirst: "Wait until your changes are saved.",
  shared: "Folder access",
  private: "Private draft",
  /** DG-327, DG-548: a new design's draft, until its approval publishes it in Design. */
  newDesignDraft: "Draft",
  newDesignDraftHint: (section: string) =>
    `Not in Design › ${section} until a design owner approves it.`,
  invalid: "Has problems",
  saved: "Saved",
  pending: "Unsaved changes",
  saving: "Saving…",
  notSaved: "Not saved",
  readOnlyKind: "This kind of document is not edited here.",
  readerOnly: "Shared with you to read. Only its authors can edit it.",
  paused: "Editing is paused, try again later.",
} as const;

/** Diagrams and components are edited here; a catalog entry is not. */
export function editable(
  session: ManagedSession | null,
  document: Pick<ManagedDocument, "kind">,
): boolean {
  return (
    offered(session, "document.write") && document.kind !== "catalog-entry"
  );
}

/**
 * What the File menu offers for `document`; the server still decides every request. `published`:
 * the page shows the current publication to someone who may read only that (`published-read.ts`):
 * held in view mode with the reason, no draft history, review, move or trash; Copy link, Make a
 * copy, Published versions and Import follow the session's offers as for a draft. A draft with
 * `canEdit: false` (a reader of someone's shared Personal folder, owner decision 2026-10-24) is
 * held the same way with its own reason. `inPersonal`: the document is in the person's own
 * Personal area (Publish to Public…). `inPlace`: whether its proposal entry is offered where it is
 * (`publishesInPlace`); without it there is no Publish….
 */
export function documentPermissions(
  session: ManagedSession | null,
  document: Pick<
    ManagedDocument,
    | "kind"
    | "publicationId"
    | "lineage"
    | "publishedAs"
    | "canEdit"
    | "parentDocumentId"
  >,
  source: "head" | "published" = "head",
  inPersonal = false,
  inPlace = true,
): ManagedDocumentPermissions {
  // DG-574: a chart of a document is shared, published, moved and trashed with that document.
  if (document.parentDocumentId)
    return {
      ...documentPermissions(
        session,
        { ...document, parentDocumentId: undefined },
        source,
        inPersonal,
        inPlace,
      ),
      submit: false,
      publish: false,
      move: false,
      delete: false,
      copy: false,
    };
  if (source === "published" || document.canEdit === false)
    return {
      edit: false,
      readOnlyReason:
        source === "published"
          ? PUBLISHED_READ_LABELS.readOnly
          : MANAGED_FILE_LABELS.readerOnly,
      history: false,
      submit: false,
      publish: false,
      move: false,
      delete: false,
      copy: canMakeCopy(session, document),
      create: offered(session, "document.create"),
    };
  const edit = editable(session, document);
  return {
    edit,
    readOnlyReason: edit
      ? null
      : document.kind === "catalog-entry"
        ? MANAGED_FILE_LABELS.readOnlyKind
        : MANAGED_FILE_LABELS.paused,
    history: offered(session, "history.read"),
    submit: inPlace && offered(session, "proposal.submit"),
    publish:
      offered(session, "proposal.submit") &&
      publishToPublicOffered(document, inPersonal),
    move: offered(session, "resource.move"),
    delete: offered(session, "document.delete"),
    copy: canMakeCopy(session, document),
    create: offered(session, "document.create"),
  };
}

/**
 * DG-315 (owner 2026-11-05): whether the proposal entry is offered where the document is. A
 * Suggest changes… someone else reviews (a reader's, or a copy's to its source) always is. A
 * Publish… (the person approves their own change, `approvesOwnProposal`) publishes the document
 * in place, so it is offered only where that changes what someone else reads: never in Public (a
 * save there is what everyone reads, with no publish step), and in the person's own Personal
 * area only where someone besides them reads the folder (it is shared); Publish to Public…
 * stays. Anywhere else (a team folder) it is.
 */
export function publishesInPlace(place: {
  /** The person approves their own change: the entry says Publish…. */
  approves: boolean;
  inPublic: boolean;
  inPersonal: boolean;
  /** Someone besides the owner reads the folder (`useFolderAudience`). */
  readByOthers: boolean;
}): boolean {
  if (!place.approves) return true;
  if (place.inPublic) return false;
  return !place.inPersonal || place.readByOthers;
}

/**
 * Why Suggest changes (or Publish) or Publish to Public must wait, or `null` when the head may be
 * proposed: while an edit is unsaved, or while the head has problems. The File menu shows it as
 * the entry's reason; a request from the explorer (DG-153), which names no head, is refused
 * with it (`proposalHead` in `action-host.tsx`).
 */
export function proposalRefusal(state: {
  settled: boolean;
  head: Pick<ManagedRevision, "valid">;
}): string | null {
  if (!state.settled) return MANAGED_FILE_LABELS.unsavedFirst;
  if (!state.head.valid) return PROPOSAL_LABELS.invalidDraft;
  return null;
}

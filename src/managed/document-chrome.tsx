/**
 * A managed document's parts of the shared top bar (owner decision of 2026-10-06: the same bar
 * as a workspace file; the server's actions sit in the File menu on the document's name, not
 * in a second header row). The File menu's entries, the save state and the Shared / Private
 * draft badges.
 */
import { templateParts } from "../spec/table-workbook.mjs";
import {
  brandKindOf,
  brandOfText,
  useDrawingSystemLabel,
} from "./brand-switch";
import { useChosenLabel } from "./design-choice-panel";
import { DESIGN_PROPERTIES_LABELS } from "./design-properties-labels";
import { chosenBadge, type ChoiceKey } from "./folder-design-model";
import { useHeldText } from "./editing/use-managed-editing";
import {
  Check,
  CloudUpload,
  Info,
  LayoutTemplate,
  Loader2,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import {
  Badge,
  Button,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  toast,
  useIsMobile,
} from "@elabs-ai/components-ui";
import { barControls } from "../shell/bar-controls";
import {
  diagramActions,
  diagramStore,
  diagramTextChangeable,
} from "../state/diagram-store";
import { useLens } from "../shell/lens-store";
import { exportCurrentYaml, focusFileMenu } from "../io/document-controls";
import { readYamlFile } from "../io/files";
import { currentMode, modeActions } from "../shell/mode-store";
import { managedPath } from "../state/managed-path";
import { heldAsPlainText, type SaveStatus } from "./editing/managed-editing";
import {
  InvalidSaveNote,
  statusWords,
  useHeldMarkdown,
} from "./editing/save-status";
import {
  managedEditing,
  useManagedEditing,
} from "./editing/use-managed-editing";
import { pickYamlFile } from "./import-yaml";
import { prepareProperties } from "./prepare-properties";
import { openAction } from "./action-host";
import { moveChartToLibrary } from "./charts/owned-charts";
import { isNewDesignDraft, NEW_DESIGN_WORDS } from "./publish-to-public";
import {
  openPackageDraft,
  useKnownPackagedDraft,
  type PackagedDraft,
} from "./design-draft-package";
import { canMakeCopy, copyMenuLabel, makeCopy } from "./copy-document";
import { copyDocumentLink } from "./copy-document-link";
import { copyDocumentMarkdown } from "./document-web/copy-markdown";
import { documentRequests } from "./folder-actions";
import {
  itemActionEntries,
  type ItemActionEntry,
  type ItemActionOffers,
} from "./menu-entries";
import { REPLACE_CONTENT_LABELS, replacementFits } from "./replace-content";
import { pickMarkdownFile, replaceFromMarkdownApply } from "./replace-markdown";
import {
  STALE_PINS_LABELS,
  updatePins,
  updatePinsFailure,
  useStalePins,
} from "./stale-pins";
import { hostedCollectionKind, readerSuggests } from "./library-collections";
import { useManagedSession } from "./session";
import {
  managedDocumentActions,
  useShownManagedDocument,
  type ShownManagedDocument,
} from "./document-store";
import type { ManagedDocument, WatchState } from "./guards";
import { useDocumentWatch, watchOffers } from "./document-watch";
import { openDetails, type DetailsTab } from "./details-store";
import { MANAGED_FILE_LABELS, proposalRefusal } from "./document-permissions";
import {
  inPersonalTree,
  managedClient,
  useKnownFolders,
  useManagedNav,
} from "./store";
import { findPlaceholders } from "./document-placeholders";
import { approvesOwnProposal } from "./self-approval";
import { heldFamily } from "./tables/table-family"; // DG-587
import { PUBLISH_COPY, proposeCopy } from "../shell/copy";

// DG-153: the File menu's gating lives beside it, pure, for the tree and the explorer.
export {
  MANAGED_FILE_LABELS,
  documentPermissions,
  editable,
} from "./document-permissions";

/**
 * One File menu entry: an entry of the shared item-actions menu (`ITEM_ACTIONS`, DG-187) with
 * what it does, its words, its icon and why it is unavailable.
 */
export type ManagedFileEntry = ItemActionEntry;

/**
 * What a confirmed Replace content does: write `file`'s text as the open diagram's text. It
 * never succeeds without writing: where the text cannot change now (the visual lens or a lens
 * switch, a drilled-into part, a view route; `diagramTextChangeable`) or the write did not take,
 * it fails, and the action host shows why.
 */
export function replaceContentApply(
  document: Pick<ManagedDocument, "kind" | "id">,
  file: Pick<File, "name" | "size" | "arrayBuffer">,
): () => Promise<void> {
  return async () => {
    // The size and UTF-8 checks every YAML import makes; a refusal reaches the action host.
    const text = await readYamlFile(file);
    if (!replacementFits(document.kind, text))
      throw new Error(REPLACE_CONTENT_LABELS.tooLarge(file.name));
    // Only the document whose menu offered this may be written (DG-187), not whatever is open now.
    if (
      diagramStore.get().path !== managedPath(document.id) ||
      !diagramTextChangeable()
    )
      throw new Error(REPLACE_CONTENT_LABELS.notWritable(file.name));
    // View mode blocks every other edit; unsaved edits show in edit mode, so switch first and
    // write nothing if a lock or a pending navigation refuses it.
    if (currentMode() === "view") modeActions.setMode("edit");
    if (currentMode() !== "edit")
      throw new Error(REPLACE_CONTENT_LABELS.notWritable(file.name));
    diagramActions.setText(text);
    if (diagramStore.get().text !== text)
      throw new Error(REPLACE_CONTENT_LABELS.notWritable(file.name));
  };
}

/** Pick a `.yaml` file and ask before the open diagram's text is replaced with it. */
async function startReplaceContent(
  document: Pick<ManagedDocument, "title" | "kind" | "id">,
): Promise<void> {
  const file = await pickYamlFile();
  if (!file) return;
  openAction({
    kind: "replace-content",
    title: document.title,
    fileName: file.name,
    apply: replaceContentApply(document, file),
    onClosed: () => focusFileMenu(),
  });
}

/**
 * DG-201: pick a `.md` file and ask before the document's text is replaced with it; the
 * confirmed replacement is a new revision with the file's exact text (`replace-markdown.ts`).
 */
async function startReplaceFromMarkdown(
  document: Pick<ManagedDocument, "id">,
): Promise<void> {
  const file = await pickMarkdownFile();
  if (!file) return;
  openAction({
    kind: "replace-markdown",
    fileName: file.name,
    apply: replaceFromMarkdownApply(document, file, {
      client: managedClient,
      editing: managedEditing,
    }),
    onClosed: () => focusFileMenu(),
  });
}

/** The Details panel on `tab`; closing it hands focus back to the File menu. */
function showDetails(document: Pick<ManagedDocument, "id">, tab: DetailsTab) {
  openDetails(document.id, tab, { onClosed: () => focusFileMenu() });
}

/**
 * The File menu for a managed document, in the order of the shared item-actions definition
 * (`itemActionEntries` on the "title" surface): the document's text and link, then who may see
 * it and its review, then where it lives and its history. Pure, for the render tests.
 */
export function managedFileMenuEntries(
  shown: Pick<ShownManagedDocument, "head" | "permissions" | "settled"> & {
    document: Pick<ShownManagedDocument["document"], "publicationId"> &
      Partial<
        Pick<
          ShownManagedDocument["document"],
          | "kind"
          | "id"
          | "title"
          | "lineage"
          | "publishedAs"
          | "parentDocumentId"
        >
      >;
  },
  /** Whether the open text may change now (`diagramTextChangeable`); read when not given. */
  textChangeable: boolean = diagramTextChangeable(),
  /** Whether the person may approve their own change (`approvesOwnProposal`): Publish…. */
  approve = false,
  /** DG-210: the person's Watch state for the document; `null` while unknown (no entries). */
  watch: WatchState | null = null,
  /**
   * DG-315: where it sits for the person. `inPersonal`: in their own Personal area (the copy
   * entry says "Make a copy", else "Copy to Personal"); `suggest`: a reader's Suggest changes…
   * makes their copy (`readerSuggests`). `template` (DG-164 S1): a template the person may copy
   * (`hostedCollectionKind`, `canMakeCopy`), whose copy entry reads "Use this template".
   */
  place: { inPersonal: boolean; suggest: boolean; template?: boolean } = {
    inPersonal: false,
    suggest: false,
  },
  /**
   * Owner 2026-11-29: Copy Markdown of the page's document (`copyDocumentMarkdown`), offered for
   * a Markdown document only; absent: not offered.
   */
  copyMarkdown: (() => void) | null = null,
  /** DG-547: the theme package a design's draft is submitted with (`useKnownPackagedDraft`). */
  packaged: PackagedDraft | null = null,
  /** DG-543: the screen is wide enough to merge a whiteboard (not offered under 600 px). */
  wide = true,
): ManagedFileEntry[] {
  const { permissions, head, settled } = shown;
  // The callbacks run on a loaded document; the render tests only read the entries' words.
  const full = shown as ShownManagedDocument;
  const kind = shown.document.kind;
  const refusal = proposalRefusal({ settled, head });
  const draftReason = refusal ? { disabledReason: refusal } : {};
  const offers: ItemActionOffers = {
    "copy-link": { run: () => void copyDocumentLink(full.document) },
    ...(copyMarkdown ? { "copy-markdown": { run: copyMarkdown } } : {}),
    // DG-574: a chart of a document has the document's access, set there.
    ...(shown.document.parentDocumentId
      ? {}
      : { access: { run: () => managedDocumentActions.openDialog("access") } }),
    // DG-190: History, Published versions and Used in open the Details panel on their tab.
    publications: { run: () => showDetails(full.document, "published") },
  };
  // Rename and Replace content follow whether the text may be edited here. Replace content also
  // needs the open text to be changeable now: not in the visual lens or mid-switch, not on a
  // drilled-into part (where `setText` would write nothing), so it is hidden there.
  if (permissions.edit) {
    offers.rename = {
      run: () =>
        openAction({
          ...documentRequests.rename(full.document),
          onClosed: () => focusFileMenu(),
        }),
    };
    if (textChangeable)
      offers["replace-content"] = {
        run: () => void startReplaceContent(full.document),
      };
    // DG-201: a document's counterpart, offered for kind "doc" only (`ITEM_ACTIONS`).
    offers["replace-markdown"] = {
      run: () => void startReplaceFromMarkdown(full.document),
    };
  }
  // "Export YAML" saves the diagram store's text; a Markdown document keeps none there.
  if (barControls(kind).export)
    offers.export = { run: () => exportCurrentYaml() };
  // Owner request 2026-10-19: a text document's fields to fill in open from here, in a window;
  // DG-199: only when its saved text has a field to fill in. DG-329: a story and a document always,
  // and a diagram: Properties is where their Design or Theme lives.
  if (
    kind === "story" ||
    kind === "doc" ||
    kind === "diagram" ||
    (kind &&
      kind !== "image" &&
      kind !== "project" &&
      kind !== "product" &&
      kind !== "theme" &&
      kind !== "document-design" &&
      kind !== "design-package" &&
      heldAsPlainText(kind) &&
      findPlaceholders(head.yaml).length > 0)
  )
    offers.properties = {
      run: () => managedDocumentActions.openDialog("properties"),
    };
  if (permissions.history)
    offers.history = { run: () => showDetails(full.document, "versions") };
  // DG-327, DG-548: a new design's draft (in the person's own Personal area, not a copy) goes to
  // its Design section for review and is never published in place (the server refuses that): its
  // one proposal entry is Suggest changes…, which proposes it into that section.
  const newDesign = isNewDesignDraft(shown.document, place.inPersonal);
  // Once approved, a theme or a document design changes from a new draft of the published one.
  const approvedDesign =
    (kind === "theme" || kind === "document-design") &&
    place.inPersonal &&
    Boolean(shown.document.publishedAs);
  // Suggest changes (Publish… for an approver), Publish to Public and Copy to Personal go through
  // the one action host (DG-153), naming the document they act on.
  // DG-547: a packaged design's draft goes for review with its theme package: the entry opens
  // that draft. A package is submitted from its own page (Submit package), so it has none here.
  const isPackage = kind === "design-package";
  if (packaged && (permissions.submit || permissions.publish))
    offers.submit = {
      label: MANAGED_FILE_LABELS.openPackage,
      dialog: false,
      run: () => void openPackageDraft(packaged),
    };
  else if (newDesign || approvedDesign) {
    if (permissions.publish && !isPackage)
      offers.submit = {
        label: PUBLISH_COPY.propose,
        run: () =>
          openAction({
            kind: "publish",
            document: full.document,
            head: full.head,
          }),
        ...draftReason,
      };
  } else if (permissions.submit && !isPackage)
    offers.submit = {
      label: proposeCopy(approve).menu,
      run: () =>
        openAction({
          kind: "submit",
          document: full.document,
          head: full.head,
        }),
      ...draftReason,
    };
  // DG-315: a reader's Suggest changes… makes their copy and opens it to edit.
  else if (place.suggest && !isPackage)
    offers.submit = {
      dialog: false,
      run: () =>
        openAction({ kind: "copy", document: full.document, suggest: true }),
    };
  if (permissions.publish && !newDesign)
    offers.publish = {
      run: () =>
        openAction({
          kind: "publish",
          document: full.document,
          head: full.head,
        }),
      ...draftReason,
    };
  // DG-588: the author's own table or workbook, published; the window says when it is in Public no more.
  if (
    (kind === "table" || kind === "workbook") &&
    shown.document.publishedAs &&
    !shown.document.parentDocumentId &&
    permissions.edit
  )
    offers["take-back"] = {
      run: () => openAction({ kind: "take-back", document: full.document }),
    };
  // Catalog entries are not indexed for uses; the workspace kinds are (DG-260: a Project too,
  // DG-256 a Product).
  if (
    kind === "diagram" ||
    kind === "component" ||
    kind === "doc" ||
    kind === "image" ||
    kind === "project" ||
    kind === "product"
  )
    offers["used-in"] = { run: () => showDetails(full.document, "used-in") };
  // DG-164 S1 (owner decision 2026-12-19): on a template, Use this template takes the copy
  // entry's place in More instead of a gray plate in the bar; it makes the private copy in
  // Personal at once, as the plate did (owner walk-through 2026-10-19).
  // DG-587: a saved table template is used from its own page.
  const saved = kind === "workbook" && templateParts(head.yaml) !== null;
  if (place.template && !saved)
    offers.copy = {
      label: MANAGED_FILE_LABELS.useTemplate,
      run: () => void makeCopy(full.document),
    };
  else if (permissions.copy)
    offers.copy = {
      label: copyMenuLabel(place.inPersonal),
      run: () => openAction({ kind: "copy", document: full.document }),
    };
  if (watch !== null) Object.assign(offers, watchOffers(full.document, watch));
  // DG-587: a table leaves its workbook from the tab strip ("Let it stand alone").
  if (kind === "chart" && shown.document.parentDocumentId && permissions.edit)
    offers["move-to-library"] = {
      run: () =>
        void moveChartToLibrary(full.document.id).finally(() =>
          focusFileMenu(),
        ),
    };
  // As the server decides it (`grow`, workbook-services.mjs): one's own standing, folder table.
  if (
    kind === "table" &&
    !shown.document.parentDocumentId &&
    permissions.edit &&
    permissions.move
  )
    offers["table-beside"] = {
      run: () =>
        openAction({
          kind: "create",
          folder: { id: full.document.folderId },
          initial: {
            kind: "table",
            folder: full.document.folderId,
            into: { beside: full.document.id, name: full.document.title },
          },
        }),
    };
  // DG-588: the server copies the current version, so a reader whose published version is an older
  // one is not offered it.
  if (
    (kind === "table" || kind === "workbook") &&
    permissions.create &&
    !saved &&
    (!full.publication ||
      full.publication.revisionId === full.document.headRevisionId)
  )
    offers["save-template"] = {
      run: () => openAction({ kind: "save-template", document: full.document }),
      ...draftReason,
    };
  if (permissions.move)
    offers.move = { run: () => managedDocumentActions.openDialog("move") };
  // DG-543: merging moves the board's content and then retires it, so it needs both rights.
  if (kind === "whiteboard" && permissions.edit && permissions.delete && wide)
    offers.merge = { run: () => managedDocumentActions.openDialog("merge") };
  if (permissions.delete)
    offers.delete = { run: () => managedDocumentActions.openDialog("delete") };
  return itemActionEntries("title", { kind: kind ?? "diagram" }, offers);
}

/**
 * Local imports beside the open file; hosted beside the open document when it is editable for
 * this session, otherwise (null) into Personal.
 */
export function importTargetFolder(
  shown: Pick<ShownManagedDocument, "permissions"> & {
    document: Pick<ManagedDocument, "folderId">;
  },
): string | null {
  return shown.permissions.edit ? shown.document.folderId : null;
}

/**
 * The File menu's entries for the managed document at `path`, gated as the menu gates them
 * (nothing until it is loaded).
 */
function useManagedFileEntries(path: string) {
  const shown = useShownManagedDocument(path);
  const session = useManagedSession();
  const folders = useKnownFolders();
  const watch = useDocumentWatch(shown?.document.id);
  const packaged = useKnownPackagedDraft(shown?.document.id);
  const folderId = shown?.document.folderId ?? null;
  const inPersonal = useManagedNav((s) =>
    folderId === null ? false : inPersonalTree(s, folderId),
  );
  // Redrawn as the lens moves, so Replace content shows exactly while the text may change.
  useLens((s) => s.target === "technical" && s.position === 0);
  // These items exist only while their menu is open: Properties gets ready as the menu opens.
  const shownKind = shown?.document.kind;
  useEffect(() => prepareProperties(shownKind), [shownKind]);
  // DG-543: merging is not offered under 600 px (item.md, "Phone").
  const phone = useIsMobile(600);
  if (!shown) return null;
  const entries = managedFileMenuEntries(
    shown,
    diagramTextChangeable(),
    approvesOwnProposal(session, shown.document, folders),
    watch,
    {
      inPersonal,
      suggest: readerSuggests(
        shown.document,
        shown.publication === null,
        shown.permissions.copy,
        folders,
      ),
      template:
        hostedCollectionKind(shown.document, folders) === "template" &&
        canMakeCopy(session, shown.document),
    },
    shown.document.kind === "doc"
      ? () =>
          copyDocumentMarkdown({
            path,
            documentId: shown.document.id,
            name: shown.document.title,
            // The export cover's author rule: the reader's own name when they own the document.
            ownerName:
              session?.subject && session.subject.id === shown.document.ownerId
                ? session.subject.displayName
                : null,
          })
      : null,
    packaged ?? null,
    !phone,
  );
  return { shown, entries };
}

export function ManagedFileItems({
  path,
  omit,
}: {
  path: string;
  /** DG-608 (C3): entries the bar draws itself (one entry per action on a screen). */
  omit?: readonly string[];
}) {
  const read = useManagedFileEntries(path);
  if (!read) return null;
  const { shown } = read;
  const entries = omit
    ? read.entries.filter((entry) => !omit.includes(entry.id))
    : read.entries;
  const reason = shown.permissions.readOnlyReason;
  return (
    <>
      {reason ? (
        <>
          <DropdownMenuLabel className="flex max-w-72 items-start gap-2 font-normal text-muted-foreground">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{MANAGED_FILE_LABELS.viewOnly(reason)}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
        </>
      ) : null}
      {entries.map((entry, index) => {
        const Icon = entry.Icon;
        const separated =
          index > 0 && entries[index - 1]!.group !== entry.group;
        return (
          <div key={entry.id} className="contents">
            {separated ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              data-managed-file-entry={entry.id}
              disabled={entry.disabledReason !== undefined}
              onSelect={() => entry.run(null)}
            >
              <Icon aria-hidden="true" />
              {entry.disabledReason ? (
                <span className="flex flex-col">
                  <span>{entry.label}</span>
                  <span className="text-meta text-muted-foreground">
                    {entry.disabledReason}
                  </span>
                </span>
              ) : (
                entry.label
              )}
            </DropdownMenuItem>
          </div>
        );
      })}
    </>
  );
}

/**
 * DG-608 (C3): a theme draft's bar proposes it for review with the screen's one accent, running
 * the File menu's own entry (a packaged draft opens its package draft, as the menu does), under
 * the menu's name for it; the File menu then leaves that entry out (`ManagedFileItems` `omit`).
 */
export function DesignDraftProposeButton({ path }: { path: string }) {
  const read = useManagedFileEntries(path);
  const reasonId = useId();
  const entry = read?.entries.find((one) => one.id === "submit");
  if (!entry) return null;
  const refused = entry.disabledReason;
  // The refusal as the bar's Edit button gives its lock reason: on hover, and read out with it.
  return (
    <>
      <Button
        variant="default"
        size="sm"
        data-slot="design-draft-propose"
        aria-disabled={refused ? true : undefined}
        aria-describedby={refused ? reasonId : undefined}
        title={refused}
        className="aria-disabled:opacity-50"
        onClick={(event) => {
          if (!refused) entry.run(event.currentTarget);
        }}
      >
        {entry.label}
      </Button>
      {refused ? (
        <span id={reasonId} className="sr-only">
          {refused}
        </span>
      ) : null}
    </>
  );
}

/** The compact bar's file entries, first in its options menu. */
export function ManagedDocumentMenuItems({ path }: { path: string }) {
  return (
    <>
      <ManagedFileItems path={path} />
      <DropdownMenuSeparator />
    </>
  );
}

/** The status's short words for the bar; the full sentence is its tooltip. */
function shortWords(status: SaveStatus): string {
  switch (status.kind) {
    case "saved":
      return MANAGED_FILE_LABELS.saved;
    case "pending":
      return MANAGED_FILE_LABELS.pending;
    case "saving":
      return MANAGED_FILE_LABELS.saving;
    default:
      return MANAGED_FILE_LABELS.notSaved;
  }
}

function StatusIcon({ status }: { status: SaveStatus }) {
  const className = "size-3.5 shrink-0";
  switch (status.kind) {
    case "saved":
      return <Check aria-hidden="true" className={className} />;
    case "pending":
      return <CloudUpload aria-hidden="true" className={className} />;
    case "saving":
      return (
        <Loader2
          aria-hidden="true"
          className={`${className} motion-safe:animate-spin`}
        />
      );
    default:
      return <TriangleAlert aria-hidden="true" className={className} />;
  }
}

/**
 * The autosave's state in the bar, like a workspace file's ("Saved", "Saving…", "Not saved").
 * A document that is not edited here reads "Saved": what is on screen is the server's.
 *
 * By default only a state that needs action shows (owner report 2026-10-10). `always` (DG-411,
 * a story in Edit, target-06/08) shows the state the whole time, "✓ Saved" included, beside the
 * name and badges: the one place a story's save state is shown. It keeps one place in the row,
 * so it no longer comes and goes as the person types; a change on its way reads "Saving…".
 */
export function ManagedSaveState({
  path,
  always = false,
}: {
  path: string;
  always?: boolean;
}) {
  const documentId = useManagedEditing((s) => s.documentId);
  const status = useManagedEditing((s) => s.status);
  const shown = useShownManagedDocument(path);
  const markdown = useHeldMarkdown();
  const own =
    shown !== null && documentId === shown.document.id
      ? status
      : ({ kind: "saved" } as const);
  // Progress belongs to Done; only actionable failure states need a separate label. Text with
  // errors says so in the errors button's list (`InvalidSaveNote`): a label here came and went
  // as the person typed and pushed the bar into its folded layout (owner report 2026-10-10).
  if (
    !always &&
    (own.kind === "saved" ||
      own.kind === "pending" ||
      own.kind === "saving" ||
      own.kind === "invalid")
  )
    return null;
  // Shown the whole time, a change on its way is one state: "Saving…" (autosave sends it).
  const shownStatus: SaveStatus =
    always && own.kind === "pending" ? { kind: "saving" } : own;
  return (
    <span
      role="status"
      data-slot="managed-save-status"
      data-status={shownStatus.kind}
      title={statusWords(shownStatus, markdown)}
      className="inline-flex items-center gap-1 text-meta text-nowrap text-muted-foreground tabular-nums"
    >
      <StatusIcon status={shownStatus} />
      {shortWords(shownStatus)}
      <span className="sr-only">{` ${statusWords(shownStatus, markdown)}`}</span>
    </span>
  );
}

/** In the top bar's problem list: why the shown document is not saved, and a download. */
export function ManagedInvalidNote({ path }: { path: string }) {
  const shown = useShownManagedDocument(path);
  if (!shown) return null;
  return (
    <InvalidSaveNote
      documentId={shown.document.id}
      title={shown.document.title}
    />
  );
}

/**
 * DG-327 (critic round 2): the mark of a new design's draft, the Private draft badge's look. It
 * says the design is not in its Design section yet, never who may open it (its owner may share
 * it).
 */
export function NewDesignDraftBadge({
  kind,
}: {
  kind: ManagedDocument["kind"];
}) {
  const words = NEW_DESIGN_WORDS[kind];
  if (!words) return null;
  const hint = MANAGED_FILE_LABELS.newDesignDraftHint(words.section);
  return (
    <Badge title={hint} variant="secondary" data-slot="new-design-draft-badge">
      {MANAGED_FILE_LABELS.newDesignDraft}
      <span className="sr-only">: {hint}</span>
    </Badge>
  );
}

/**
 * Private draft and Has problems, beside the document's name. `problems` false: a diagram in
 * edit mode shows its problems on Done instead (DG-164 S2: a state is shown once).
 */
export function ManagedDocumentBadges({
  path,
  problems = true,
}: {
  path: string;
  problems?: boolean;
}) {
  const shown = useShownManagedDocument(path);
  const folders = useKnownFolders();
  const heldText = useHeldText();
  const kind = shown?.document.kind;
  const choiceKey: ChoiceKey | null =
    kind === "doc"
      ? "design"
      : kind === "story"
        ? "template"
        : kind === "diagram"
          ? "theme"
          : null;
  const labelOf = useChosenLabel(
    heldText,
    choiceKey ?? "design",
    choiceKey !== null,
  );
  const [updatingPins, setUpdatingPins] = useState(false);
  const folderId = shown?.document.folderId ?? null;
  // DG-610: read from the held text, so the chip follows a switch without a reload.
  const brandKind = brandKindOf(kind);
  const off = useMemo(
    () =>
      brandKind !== null &&
      // No parse on each keystroke of a text that cannot hold the line.
      /brand/i.test(heldText) &&
      brandOfText(heldText, brandKind).brand.state === "off",
    [heldText, brandKind],
  );
  const system = useDrawingSystemLabel(
    heldText,
    choiceKey ?? "design",
    folderId ?? "",
    off,
  );
  const inPersonal = useManagedNav((s) =>
    folderId === null ? false : inPersonalTree(s, folderId),
  );
  // DG-469: listed by the server only for a person who may save the document.
  const stalePins = useStalePins(
    shown?.document.id ?? null,
    shown?.head.id ?? null,
  );
  if (!shown) return null;
  const { document, head } = shown;
  const pinsStale = shown.permissions.edit && stalePins.length > 0;
  // Owner walk-through 2026-10-19: a document under Public/Templates says it is a template.
  // DG-164 S1: its "Use this template" is in More (`managedFileMenuEntries`), not in the bar.
  const template = hostedCollectionKind(document, folders) === "template";
  const chosen = choiceKey ? chosenBadge(heldText, choiceKey, labelOf) : null;
  return (
    <span
      data-slot="managed-document-badges"
      className="flex items-center gap-1.5"
    >
      {/* DG-454: a state mark is a filled badge, never a bordered one (`ui-controls.md`). */}
      {template ? (
        <Badge
          variant="secondary"
          title={MANAGED_FILE_LABELS.templateHint}
          data-slot="template-badge"
        >
          <LayoutTemplate aria-hidden="true" className="size-3" />
          {MANAGED_FILE_LABELS.template}
        </Badge>
      ) : null}
      {document.visibility === "private" ? (
        <Badge
          aria-label="Private draft: only you can access this draft"
          title="Only you can access this draft."
          variant="secondary"
        >
          {MANAGED_FILE_LABELS.private}
        </Badge>
      ) : isNewDesignDraft(document, inPersonal) ? (
        <NewDesignDraftBadge kind={document.kind} />
      ) : null}
      {/* DG-611: shown only when the asset has its own design choice; following shows nothing. */}
      {/* DG-610: off brand takes that chip's place, so the system is named once. */}
      {off ? (
        <Badge variant="secondary" data-slot="off-brand-badge">
          {DESIGN_PROPERTIES_LABELS.brand.chip(system)}
        </Badge>
      ) : chosen ? (
        <Badge variant="secondary" data-slot="design-chosen-badge">
          {chosen}
        </Badge>
      ) : null}
      {head.valid || !problems ? null : (
        <Badge variant="warning">{MANAGED_FILE_LABELS.invalid}</Badge>
      )}
      {/* DG-469: the stale-pin state is shown once, here; Update pins is a gray plate. */}
      {pinsStale ? (
        <>
          <Badge
            variant="secondary"
            title={STALE_PINS_LABELS.hint}
            data-slot="stale-pins"
          >
            {STALE_PINS_LABELS.notice(stalePins.length)}
          </Badge>
          <Button
            size="sm"
            variant="secondary"
            disabled={updatingPins}
            data-slot="update-pins"
            onClick={() => {
              setUpdatingPins(true);
              void updatePins(document, {
                client: managedClient,
                editing: managedEditing,
              })
                .then(() => toast.success(STALE_PINS_LABELS.updated))
                .catch((error: unknown) =>
                  toast.error(updatePinsFailure(error)),
                )
                .finally(() => setUpdatingPins(false));
            }}
          >
            {STALE_PINS_LABELS.action}
          </Button>
        </>
      ) : null}
    </span>
  );
}

/**
 * Folder names from the top of the document's tree down to its own folder, as far as known. A
 * table of a workbook or document has that one's name after them (DG-587).
 */
export function useManagedFolderTrail(path: string): string[] {
  const shown = useShownManagedDocument(path);
  const folders = useKnownFolders();
  if (!shown) return [];
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const trail: string[] = [];
  let current = byId.get(shown.document.folderId);
  for (let depth = 0; current && depth < 16; depth += 1) {
    trail.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  if (shown.document.kind === "table" && shown.document.parentDocumentId) {
    const parent = heldFamily(shown.document.parentDocumentId)?.parent;
    if (parent) trail.push(parent.title);
  }
  return trail;
}

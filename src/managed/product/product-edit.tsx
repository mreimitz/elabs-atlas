/**
 * DG-257: the product page's edit mode, in place (no tabbed form). While Edit is on and Form is
 * chosen, the reading page grows its controls where the content is, and keeps its one layout
 * (DG-311, owner review 2026-11-02, "a document with a margin"): the name and the lead are typed
 * in place, as a document's title is (`NameField`, `SummaryField`: no box, the focus ring alone);
 * the mark carries a pencil and its menu (DG-311: Choose from catalog…, Upload image…, Remove
 * icon); a part that is set (the illustration, the documentation, the presentation, the pictures)
 * keeps its eyebrow and its place in the text column, with Replace…, New…, Open (the
 * documentation, edited on its own page) and Remove at the eyebrow's end; the parts not set wait
 * as one quiet list of rows with Choose… and New… (`SlotSection`, `GalleryEditor`); and in the
 * margin the people by category with Remove and Add person…, the facts as underlined fields in
 * the same label-and-value grid the reader sees, and the sub-products as rows with Move out…
 * and Move here….
 *
 * The sections, headings and rows are the ones the reading page draws (`profile-page.tsx`); no
 * product-only styling.
 *
 * Every control writes the product file's text through the text store, exactly as a keystroke
 * in Source does (`product-text.mjs`, which keeps comments and key order), so the draft lock,
 * presence, autosave, the server's save checks and Save/Discard are the text workspace's. The
 * pickers are the DG-160 picker in its choose-only mode, locked to the product folder and the
 * slot's kind (a sub-product's documents shown but not offered). Moving a sub-product is a folder
 * move (the Move dialog with the server's preview); the server then writes both products'
 * `children` (contract §5), so a move waits until every edit here is saved.
 */
import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Text,
  Textarea,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import {
  FolderInput,
  LibraryBig,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  productAttributeText,
  productDefaultText,
  productHeaderText,
  productIconCatalogText,
  productListText,
  productPeopleText,
} from "../../../server/managed/product-text.mjs";
import {
  applyIdentity,
  BUILT_IN_ILLUSTRATION_BLANK,
} from "../../home/starters";
import { openAction } from "../action-host";
import { createPromoteKeys } from "../authoring/image-promote";
import { afterCreate, documentCreateBody } from "../create-target";
import { declaredVersion } from "../editing/managed-editing";
import { moveErrorMessage } from "../move-dialog";
import { PersonButton } from "../person-card";
import { managedClient, useKnownFolders } from "../store";
import { WithTooltip } from "../../shell/with-tooltip";
import { CatalogChooser } from "../reference-picker/catalog-chooser";
import { Organizer } from "../profile/organizer";
import { appendUnique } from "../profile/organizer-order";
import {
  PROFILE_EMPTY_ROW,
  PROFILE_EMPTY_ROW_ICON,
  PROFILE_EMPTY_ROW_LABEL,
  PROFILE_FACTS_GRID,
  PROFILE_INLINE_FIELD,
  PROFILE_UNDERLINE_FIELD,
  PROFILE_LOGO_MARK,
  PROFILE_PHONE_TARGET,
  PROFILE_ROW_ACTIONS,
  ProfileSection,
} from "../profile/profile-page";
import { ProfileGlyph, useDocumentPicture } from "../profile/profile-picture";
import { listedProductIcon } from "../profile/product-icon";
import { kindListIcon } from "../asset-kinds";
import { usedInHref } from "../used-in";
import { SurfaceLink } from "../../interaction/surface-link";
import { uploadIntoFolder } from "../profile/profile-upload";
import {
  PersonDialogRefusal,
  ProjectPersonDialog,
} from "../project/project-person-dialog";
import { attributeText } from "../project/project-view";
import type { AttributeValue } from "../project/project-descriptor";
import type { SubjectDisplay } from "../guards";
import type {
  ProductAsset,
  ProductDefaultSlot,
  ProductNode,
  ProductPicture,
} from "./product-guards";
import {
  PRODUCT_LIMITS,
  attributeFromInput,
  attributeKeyFromLabel,
  attributeKeyProblem,
  categorySubjects,
  childOrder,
  newAttributeKey,
  peopleCategories,
  type ProductDraft,
  type ProductPickField,
} from "./product-draft";
import { productFromEntryReference } from "./product-create";
import { categoryLabel, keyLabel } from "./product-page-model";

export const PRODUCT_EDIT_LABELS = {
  name: "Product name",
  namePlaceholder: "Product name",
  summary: "Summary",
  summaryPlaceholder: "What the product is, in a sentence or two",
  slot: {
    icon: "Icon",
    illustration: "Illustration",
    documentation: "Documentation",
    presentation: "Story",
  } satisfies Record<ProductDefaultSlot, string>,
  none: {
    icon: "No icon yet.",
    illustration: "No illustration yet.",
    documentation: "No documentation yet.",
    presentation: "No story yet.",
  } satisfies Record<ProductDefaultSlot, string>,
  choose: "Choose…",
  replace: "Replace…",
  remove: "Remove",
  create: "New…",
  open: "Open",
  createName: (product: string, slot: string) => `${product} – ${slot}`,
  createFailed: "The new document could not be made. Try again.",
  someProduct: "Product",
  chosen: "Saving the choice…",
  restricted: "You cannot open this document.",
  untitled: "Untitled document",
  iconMenu: "Change the icon",
  iconCatalog: "Choose from catalog…",
  iconCatalogTitle: "Choose the product's icon",
  iconCatalogDescription:
    "Choose an icon from a vendor's catalog. It replaces the product's current icon.",
  iconUpload: "Upload image…",
  iconUploading: "Uploading the image…",
  iconRemove: "Remove icon",
  iconRefused:
    "A product's icon comes from a vendor's catalog entry; the general icons are not offered.",
  iconNotSvg: "A product's icon must be an SVG image.",
  gallery: "Pictures",
  noGallery: "No pictures yet.",
  galleryOrder: "The page shows the pictures in this order.",
  addPicture: "Add…",
  people: "People",
  noPeople: "No one yet.",
  addPerson: "Add person…",
  addPersonTitle: (category: string) => `Add to ${category}`,
  addPersonDescription:
    "Find a colleague by name. They show on the product page.",
  addPersonWaits: "Wait until your changes are saved, then add them again.",
  addPersonSubmit: "Add",
  removePerson: (name: string) => `Remove ${name}`,
  someone: "Someone",
  facts: "Product facts",
  noFacts: "No facts yet.",
  factName: "Name",
  factValue: "Value",
  factNameOf: (key: string) => `Name of ${keyLabel(key)}`,
  factValueOf: (key: string) => `Value of ${keyLabel(key)}`,
  factList: "A list is edited in Source.",
  removeFact: (key: string) => `Remove ${keyLabel(key)}`,
  addFact: "Add a fact",
  subproducts: "Sub-products",
  noSubproducts: "No sub-products yet.",
  subproductActions: (name: string) => `Actions for ${name}`,
  moveOut: "Move out of this product…",
  moveHere: "Move here…",
  moveWaits: "Moving waits until every change here is saved.",
  moveSelf: "That is this product or one above it.",
  moveNoParent: "This product's folder is not known yet. Try again.",
} as const;

/** A control's height on a phone: a 44 px target (owner review 2026-11-02, M14). */
export const PHONE_TARGET = PROFILE_PHONE_TARGET;

/**
 * DG-311: a field typed in place, as a document's title is: no box and no border, the focus
 * ring alone shows it. The page's type rules (`web-grid.css`, by `data-part`) give it its size.
 */
const INLINE_FIELD = PROFILE_INLINE_FIELD;
/** DG-311: a fact's field in the margin: a hairline under it, the brand colour while it has focus. */
const UNDERLINE_FIELD = PROFILE_UNDERLINE_FIELD;
/** DG-311: a part not set, as one quiet row of the text column (a 16 px kind icon, its name, Choose…). */
const EMPTY_ROW = PROFILE_EMPTY_ROW;
const EMPTY_ROW_ICON = PROFILE_EMPTY_ROW_ICON;
const EMPTY_ROW_LABEL = PROFILE_EMPTY_ROW_LABEL;
const ACTIONS = PROFILE_ROW_ACTIONS;
/** A sub-product's row in edit mode: the page's quiet link row (as the reader's), no chevron. */
const SUB_LINK =
  "flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-sm py-1 text-body font-semibold text-foreground no-underline hover:underline max-sm:min-h-11";
/** A fact's name field is as wide as its text, never narrower than this many characters. */
const FACT_KEY_SIZE = 6;

/** What the edit controls work with; null while the page is only read. */
export interface ProductEditing {
  draft: ProductDraft;
  documentId: string;
  /** The product folder: the pickers are locked to it, a sub-product moves into it. */
  folderId: string;
  /** Every edit is saved (a sub-product move waits for it). */
  settled: boolean;
  /** Writes `change(text)` into the file; a null answer shows that the text is unwritable. */
  write: (change: (text: string) => string | null) => void;
  pick: (field: ProductPickField) => Promise<string | null>;
}

/** The name, in place of the heading. */
/**
 * The name, as the heading it replaces: one line of text that wraps where the heading would
 * (a text area sized to its content, never an input that clips a long name at its edge). Enter
 * does nothing; a pasted line break becomes a space.
 */
export function NameField({ editing }: { editing: ProductEditing }) {
  const { draft, write } = editing;
  return (
    <Textarea
      aria-label={PRODUCT_EDIT_LABELS.name}
      data-slot="product-name-input"
      placeholder={PRODUCT_EDIT_LABELS.namePlaceholder}
      value={draft.name}
      maxLength={PRODUCT_LIMITS.name}
      rows={1}
      data-part="title"
      className={cn(
        INLINE_FIELD,
        "min-w-0 resize-none overflow-hidden text-display font-semibold field-sizing-content",
      )}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}
      onChange={(event) => {
        const name = event.target.value.replace(/[\r\n]+/g, " ");
        write((text) => productHeaderText(text, { name }));
      }}
    />
  );
}

export function SummaryField({ editing }: { editing: ProductEditing }) {
  const { draft, write } = editing;
  return (
    <Textarea
      aria-label={PRODUCT_EDIT_LABELS.summary}
      data-slot="product-summary-input"
      placeholder={PRODUCT_EDIT_LABELS.summaryPlaceholder}
      value={draft.summary}
      maxLength={PRODUCT_LIMITS.summary}
      rows={2}
      data-part="dek"
      className={cn(
        INLINE_FIELD,
        "max-w-prose resize-none text-muted-foreground field-sizing-content",
      )}
      onChange={(event) => {
        const summary = event.target.value;
        write((text) => productHeaderText(text, { summary: summary || null }));
      }}
    />
  );
}

const ICON_TYPE = "image/svg+xml";

/**
 * The header's icon tile while editing: the icon as the page shows it, and behind it a menu
 * with Choose from catalog… (`defaults.icon` names the entry, so the icon follows it), Upload
 * image… (an SVG Image asset in the product folder) and Remove icon.
 */
export function IconMenu({
  editing,
  catalog,
}: {
  editing: ProductEditing;
  /** The catalog entry the product names, whose icon shows when it has none of its own. */
  catalog: string | null;
}) {
  const { draft } = editing;
  const [choosing, setChoosing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const keys = useMemo(() => createPromoteKeys(() => crypto.randomUUID()), []);
  const set = draft.defaults.icon !== null || draft.iconCatalog !== null;
  const upload = async (files: File[]) => {
    // A product's icon is an SVG Image asset (DG-256 §3); the save refuses any other picture.
    if (files[0]?.type !== ICON_TYPE) {
      toast.error(PRODUCT_EDIT_LABELS.iconNotSvg);
      return;
    }
    setUploading(true);
    try {
      const { documentIds, problems } = await uploadIntoFolder(
        managedClient(),
        keys,
        {
          documentId: editing.documentId,
          folderId: editing.folderId,
          files: files.slice(0, 1),
        },
      );
      for (const problem of problems) toast.error(problem);
      const id = documentIds[0];
      if (id) editing.write((text) => productDefaultText(text, "icon", id));
    } finally {
      setUploading(false);
    }
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-slot="product-icon-menu"
            data-state={set ? "set" : "empty"}
            aria-label={PRODUCT_EDIT_LABELS.iconMenu}
            aria-busy={uploading || undefined}
            className={cn(
              PROFILE_LOGO_MARK,
              "cursor-pointer outline-1 outline-offset-4 outline-[color:var(--rule-strong)] outline-dashed hover:bg-accent focus-visible:focus-ring",
            )}
          >
            <ProfileGlyph
              mark="any"
              profile={{
                iconDocumentId: draft.defaults.icon,
                kind: "product",
                catalog,
                iconCatalog: draft.iconCatalog,
              }}
            />
            {/* The pencil says the mark is the control (the mock's badge). */}
            <span
              aria-hidden="true"
              className="absolute -end-2 -bottom-2 flex size-5.5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-xs"
            >
              <Pencil className="size-3" />
            </span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => setChoosing(true)}>
            <LibraryBig aria-hidden="true" />
            {PRODUCT_EDIT_LABELS.iconCatalog}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={uploading}
            onSelect={() => file.current?.click()}
          >
            <Upload aria-hidden="true" />
            {uploading
              ? PRODUCT_EDIT_LABELS.iconUploading
              : PRODUCT_EDIT_LABELS.iconUpload}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {/* P4: library gap — DropdownMenuItem has no destructive variant; Remove icon relies
              on its icon and its word, and Undo brings the icon back. */}
          <DropdownMenuItem
            disabled={!set}
            onSelect={() =>
              editing.write((text) => productDefaultText(text, "icon", null))
            }
          >
            <Trash2 aria-hidden="true" />
            {PRODUCT_EDIT_LABELS.iconRemove}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={file}
        type="file"
        accept={ICON_TYPE}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length > 0) void upload(files);
        }}
      />
      {/* DG-516: the search modal's icons view (`CatalogChooser`), ranked in the browser. */}
      <CatalogChooser
        open={choosing}
        view="icons"
        title={PRODUCT_EDIT_LABELS.iconCatalogTitle}
        description={PRODUCT_EDIT_LABELS.iconCatalogDescription}
        onClose={() => setChoosing(false)}
        onChoose={(entry) => {
          setChoosing(false);
          // The general (Lucide) icons name no product; the server refuses them too.
          if (entry.vendor === "lucide") {
            toast.error(PRODUCT_EDIT_LABELS.iconRefused);
            return;
          }
          const reference = productFromEntryReference(entry);
          editing.write((text) => productIconCatalogText(text, reference));
        }}
      />
    </>
  );
}

function assetName(asset: ProductAsset | null | undefined): string | null {
  if (!asset) return null;
  if (asset.status === "restricted") return PRODUCT_EDIT_LABELS.restricted;
  return asset.title ?? PRODUCT_EDIT_LABELS.untitled;
}

/** A new document (documentation) or illustration diagram for New…, in the product folder. */
async function createPart(
  slot: "documentation" | "illustration",
  name: string,
  folderId: string,
): Promise<string> {
  if (slot === "documentation") {
    const created = await managedClient().createDocument(
      documentCreateBody(name, folderId),
    );
    return created.id;
  }
  const yaml = applyIdentity(BUILT_IN_ILLUSTRATION_BLANK, name, "");
  const created = await managedClient().createDocument({
    folderId,
    title: name,
    kind: "diagram",
    yaml,
    schemaVersion: declaredVersion(yaml) ?? "1",
    dependencySelections: [],
  });
  return created.id;
}

/** The document kind a slot holds, for the quiet row's icon. */
const SLOT_KIND = {
  illustration: "diagram",
  documentation: "doc",
  presentation: "story",
} as const;

/**
 * One default (the illustration, the documentation, the presentation) while editing. Set: the
 * part under its eyebrow, where the reader sees it, with Replace…, New… where Atlas can make one,
 * Open for the documentation (it is edited on its own page; owner decision 2026-11-02) and Remove
 * at the eyebrow's end. Not set: one quiet row of the text column, its kind's icon, its name and
 * Choose… (and New…). A reader never sees an empty part (owner review 2026-11-02, B4).
 */
export function SlotSection({
  slot,
  editing,
  resolved,
  children,
}: {
  slot: Exclude<ProductDefaultSlot, "icon">;
  editing: ProductEditing;
  /** The server's asset for this slot (its title), once it has answered. */
  resolved: ProductAsset | null;
  /** What the reading page draws for the slot, while it still names the resolved asset. */
  children: ReactNode;
}) {
  const id = editing.draft.defaults[slot];
  const label = PRODUCT_EDIT_LABELS.slot[slot];
  const [creating, setCreating] = useState(false);
  const name =
    id === null
      ? null
      : resolved?.documentId === id
        ? assetName(resolved)
        : PRODUCT_EDIT_LABELS.chosen;
  const set = (documentId: string | null) =>
    editing.write((text) => productDefaultText(text, slot, documentId));
  // A presentation cannot be made on the server yet (DG-227): it is chosen only.
  const creatable = slot !== "presentation";
  const create = async () => {
    if (slot === "presentation") return;
    setCreating(true);
    try {
      const folderId = editing.folderId;
      const documentId = await createPart(
        slot,
        PRODUCT_EDIT_LABELS.createName(
          editing.draft.name.trim() || PRODUCT_EDIT_LABELS.someProduct,
          label,
        ),
        folderId,
      );
      set(documentId);
      afterCreate(folderId, documentId).open();
    } catch {
      toast.error(PRODUCT_EDIT_LABELS.createFailed);
    } finally {
      setCreating(false);
    }
  };
  const choose = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={PHONE_TARGET}
      onClick={() => {
        void editing.pick(slot).then((chosen) => {
          if (chosen !== null) set(chosen);
        });
      }}
    >
      {id === null ? PRODUCT_EDIT_LABELS.choose : PRODUCT_EDIT_LABELS.replace}
      <span className="sr-only"> {label}</span>
    </Button>
  );
  const make = creatable ? (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={PHONE_TARGET}
      disabled={creating}
      onClick={() => void create()}
    >
      {PRODUCT_EDIT_LABELS.create}
      <span className="sr-only"> {label}</span>
    </Button>
  ) : null;
  if (id === null) {
    const Icon = kindListIcon(SLOT_KIND[slot]);
    return (
      <div
        data-slot="product-slot"
        data-default={slot}
        data-state="empty"
        className={EMPTY_ROW}
      >
        <Icon aria-hidden="true" className={EMPTY_ROW_ICON} />
        <span className={EMPTY_ROW_LABEL}>{label}</span>
        <div className={ACTIONS}>
          {choose}
          {make}
        </div>
      </div>
    );
  }
  return (
    <div
      data-slot="product-slot"
      data-default={slot}
      data-state="set"
      className="min-w-0"
    >
      <ProfileSection
        variant="eyebrow"
        title={label}
        action={
          <div className={ACTIONS}>
            {choose}
            {make}
            {slot === "documentation" ? (
              <Button
                asChild
                variant="ghost"
                size="sm"
                className={PHONE_TARGET}
              >
                <a href={usedInHref(id)}>
                  {PRODUCT_EDIT_LABELS.open}
                  <span className="sr-only"> {label}</span>
                </a>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={PHONE_TARGET}
              onClick={() => set(null)}
            >
              {PRODUCT_EDIT_LABELS.remove}
              <span className="sr-only"> {label}</span>
            </Button>
          </div>
        }
      >
        {children ?? (
          <Text tone="muted" className="break-words">
            {name ?? PRODUCT_EDIT_LABELS.none[slot]}
          </Text>
        )}
      </ProfileSection>
    </div>
  );
}

function GalleryTile({
  documentId,
  title,
}: {
  documentId: string;
  title: string;
}) {
  const src = useDocumentPicture(documentId);
  return (
    <div
      className="flex min-w-0 flex-col gap-1.5"
      data-product-picture={documentId}
    >
      <span className="block aspect-video w-full overflow-hidden rounded-md border border-border bg-muted">
        {src ? (
          <img
            src={src}
            alt=""
            draggable={false}
            className="size-full object-cover"
          />
        ) : null}
      </span>
      <Text variant="caption" tone="muted" className="min-w-0 break-words">
        {title}
      </Text>
    </div>
  );
}

/**
 * The pictures in edit mode: under their eyebrow, the tiles as the reader sees them with their
 * order, swap and remove under each (the organizer) and Add…; none yet, one quiet row of the
 * text column (as `SlotSection` draws one).
 */
export function GalleryEditor({
  editing,
  gallery,
  title,
}: {
  editing: ProductEditing;
  gallery: readonly ProductPicture[];
  /** The section's title, as the reading page names it. */
  title: string;
}) {
  const ids = editing.draft.gallery;
  const titleOf = (id: string) => {
    const picture = gallery.find((p) => p.documentId === id);
    if (!picture) return PRODUCT_EDIT_LABELS.chosen;
    if (picture.status === "restricted") return PRODUCT_EDIT_LABELS.restricted;
    return picture.caption ?? picture.title ?? PRODUCT_EDIT_LABELS.untitled;
  };
  const setList = (list: readonly string[]) =>
    editing.write((text) => productListText(text, "gallery", list));
  const add = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={PHONE_TARGET}
      disabled={ids.length >= PRODUCT_LIMITS.gallery}
      onClick={() => {
        void editing.pick("gallery").then((chosen) => {
          if (chosen === null) return;
          const { list } = appendUnique(
            editing.draft.gallery,
            [chosen],
            PRODUCT_LIMITS.gallery,
          );
          setList(list);
        });
      }}
    >
      {PRODUCT_EDIT_LABELS.addPicture}
      <span className="sr-only"> {PRODUCT_EDIT_LABELS.gallery}</span>
    </Button>
  );
  if (ids.length === 0) {
    const Icon = kindListIcon("image");
    return (
      <div
        data-slot="product-gallery-edit"
        data-state="empty"
        className={EMPTY_ROW}
      >
        <Icon aria-hidden="true" className={EMPTY_ROW_ICON} />
        <span className={EMPTY_ROW_LABEL}>{PRODUCT_EDIT_LABELS.gallery}</span>
        <div className={ACTIONS}>{add}</div>
      </div>
    );
  }
  return (
    <ProfileSection
      slot="product-gallery-edit"
      data-state="set"
      variant="eyebrow"
      title={title}
      action={<div className={ACTIONS}>{add}</div>}
    >
      <Text variant="caption" tone="muted">
        {PRODUCT_EDIT_LABELS.galleryOrder}
      </Text>
      <Organizer
        ids={ids}
        label={PRODUCT_EDIT_LABELS.gallery}
        layout="grid"
        variant="row"
        nameOf={titleOf}
        render={(id) => <GalleryTile documentId={id} title={titleOf(id)} />}
        onChange={setList}
        pick={() => editing.pick("gallery")}
      />
    </ProfileSection>
  );
}

/** How often, and how long, an Add person… waits for the edits before it to be saved. */
const SETTLE_POLL_MS = 100;
const SETTLE_WAIT_MS = 15_000;

/**
 * People by category, in the margin as the reader sees them: a caption per category, each person
 * with their avatar, their name and Remove, and Add person… per category.
 */
export function PeopleEditor({
  editing,
  people,
}: {
  editing: ProductEditing;
  /** The server's people (their display names), once it has answered. */
  people: readonly (readonly [string, readonly SubjectDisplay[]])[];
}) {
  const [adding, setAdding] = useState<string | null>(null);
  // The names of people added here, until the server's answer names them.
  const [named, setNamed] = useState<ReadonlyMap<string, string>>(new Map());
  const nameOf = (subject: string) => {
    for (const [, list] of people) {
      const hit = list.find((person) => person.id === subject);
      if (hit) return hit.displayName;
    }
    return named.get(subject) ?? PRODUCT_EDIT_LABELS.someone;
  };
  const { draft } = editing;
  const write = (category: string, subjects: readonly string[]) =>
    editing.write((text) => productPeopleText(text, category, subjects));
  // The editing state an Add in flight reads after it waited (the draft, whether it is saved).
  const latest = useRef(editing);
  useEffect(() => {
    latest.current = editing;
  }, [editing]);
  /** Resolves once every edit here is saved; refuses after a while. */
  const whenSettled = async () => {
    for (let waited = 0; !latest.current.settled; waited += SETTLE_POLL_MS) {
      if (waited >= SETTLE_WAIT_MS)
        throw new PersonDialogRefusal(PRODUCT_EDIT_LABELS.addPersonWaits);
      await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
    }
  };
  return (
    <ProfileSection
      slot="product-people-edit"
      title={PRODUCT_EDIT_LABELS.people}
    >
      <dl className="m-0 flex min-w-0 flex-col gap-3">
        {peopleCategories(draft.people).map((category) => {
          const subjects = categorySubjects(draft.people, category);
          const label = categoryLabel(category);
          return (
            <div
              key={category}
              data-people-category={category}
              className="flex min-w-0 flex-col gap-1"
            >
              <dt className="text-caption text-muted-foreground">{label}</dt>
              <dd className="m-0 flex min-w-0 flex-col items-start">
                {subjects.length === 0 ? (
                  <Text variant="caption" tone="muted" className="py-1">
                    {PRODUCT_EDIT_LABELS.noPeople}
                  </Text>
                ) : (
                  <ul className="m-0 flex w-full min-w-0 list-none flex-col p-0">
                    {subjects.map((subject) => {
                      const name = nameOf(subject);
                      return (
                        <li
                          key={subject}
                          className="flex min-h-10 min-w-0 items-center gap-2.5 py-1"
                        >
                          <PersonButton
                            person={{ subjectId: subject, name }}
                            size="md"
                            place="other"
                            line={label}
                          />
                          <Text className="min-w-0 flex-1 font-semibold break-words">
                            {name}
                          </Text>
                          <WithTooltip
                            label={PRODUCT_EDIT_LABELS.removePerson(name)}
                          >
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              className="max-sm:size-11"
                              aria-label={PRODUCT_EDIT_LABELS.removePerson(
                                name,
                              )}
                              onClick={() =>
                                write(
                                  category,
                                  subjects.filter((s) => s !== subject),
                                )
                              }
                            >
                              <X aria-hidden="true" />
                            </Button>
                          </WithTooltip>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={cn("-ms-2", PHONE_TARGET)}
                  disabled={subjects.length >= PRODUCT_LIMITS.categoryPeople}
                  onClick={() => setAdding(category)}
                >
                  <Plus aria-hidden="true" />
                  {PRODUCT_EDIT_LABELS.addPerson}
                  <span className="sr-only"> {label}</span>
                </Button>
              </dd>
            </div>
          );
        })}
      </dl>
      <ProjectPersonDialog
        open={adding !== null}
        onOpenChange={(open) => {
          if (!open) setAdding(null);
        }}
        title={PRODUCT_EDIT_LABELS.addPersonTitle(
          adding ? categoryLabel(adding) : "",
        )}
        description={PRODUCT_EDIT_LABELS.addPersonDescription}
        submit={PRODUCT_EDIT_LABELS.addPersonSubmit}
        folderId={editing.folderId}
        exclude={adding ? categorySubjects(draft.people, adding) : []}
        onSubmit={async (choice) => {
          if (adding === null) return;
          if (typeof choice.person === "string") {
            const subject = choice.person;
            setNamed((map) => new Map(map).set(subject, choice.displayName));
            write(adding, [
              ...categorySubjects(editing.draft.people, adding),
              subject,
            ]);
            return;
          }
          // A colleague found by name may not be an Atlas person yet: the server makes them one
          // (`PUT …/people` with their directory identity), once every edit here is saved, and
          // the page then takes the new head as it takes any other.
          await whenSettled();
          const { etag } = await managedClient().getDocument(
            editing.documentId,
          );
          const answer = await managedClient().setProductPeople(
            editing.documentId,
            etag,
            adding,
            [
              ...categorySubjects(latest.current.draft.people, adding),
              choice.person,
            ],
          );
          setNamed((map) => {
            const next = new Map(map);
            for (const [, list] of answer.product.people)
              for (const person of list)
                next.set(person.id, person.displayName);
            return next;
          });
        }}
        slot="product-person-dialog"
      />
    </ProfileSection>
  );
}

/**
 * One fact as a row of the margin's grid, its name beside its value as the reader sees them, both
 * underlined fields. The name field shows the name in the page's words (`keyLabel`) and writes
 * the key they make.
 */
function FactRow({
  name,
  value,
  others,
  editing,
}: {
  name: string;
  value: AttributeValue;
  others: readonly string[];
  editing: ProductEditing;
}) {
  const ids = useId();
  const [label, setLabel] = useState(keyLabel(name));
  useEffect(() => setLabel(keyLabel(name)), [name]);
  const key = attributeKeyFromLabel(label);
  const problem = key === name ? null : attributeKeyProblem(key, others);
  const list = Array.isArray(value);
  const rename = () => {
    if (key === name) return;
    if (problem !== null) return;
    editing.write((text) =>
      productAttributeText(text, key, value, { from: name }),
    );
  };
  return (
    <Fragment>
      <dt data-product-fact={name} className="flex min-w-0 items-start">
        <Input
          aria-label={PRODUCT_EDIT_LABELS.factNameOf(name)}
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem ? `${ids}-problem` : undefined}
          placeholder={PRODUCT_EDIT_LABELS.factName}
          size={Math.max(label.length, FACT_KEY_SIZE)}
          value={label}
          maxLength={64}
          className={cn(
            UNDERLINE_FIELD,
            "min-w-0 text-muted-foreground field-sizing-content",
          )}
          onChange={(event) => setLabel(event.target.value)}
          onBlur={rename}
          onKeyDown={(event) => {
            if (event.key === "Enter") rename();
          }}
        />
      </dt>
      <dd className="m-0 flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-start gap-1">
          <Textarea
            aria-label={PRODUCT_EDIT_LABELS.factValueOf(name)}
            placeholder={PRODUCT_EDIT_LABELS.factValue}
            value={list ? attributeText(value) : String(value)}
            disabled={list}
            maxLength={PRODUCT_LIMITS.attributeValue}
            rows={1}
            className={cn(
              UNDERLINE_FIELD,
              "min-w-0 flex-1 resize-none break-words field-sizing-content",
            )}
            onKeyDown={(event) => {
              // A fact's value is one line; it wraps but takes no line break.
              if (event.key === "Enter") event.preventDefault();
            }}
            onChange={(event) => {
              const next = attributeFromInput(value, event.target.value);
              editing.write((text) => productAttributeText(text, name, next));
            }}
          />
          <WithTooltip label={PRODUCT_EDIT_LABELS.removeFact(name)}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="-me-2 max-sm:-my-2.5 max-sm:size-11"
              aria-label={PRODUCT_EDIT_LABELS.removeFact(name)}
              onClick={() =>
                editing.write((text) => productAttributeText(text, name, null))
              }
            >
              <X aria-hidden="true" />
            </Button>
          </WithTooltip>
        </div>
        {problem ? (
          <Text
            id={`${ids}-problem`}
            variant="caption"
            className="text-destructive"
          >
            {problem}
          </Text>
        ) : list ? (
          <Text variant="caption" tone="muted">
            {PRODUCT_EDIT_LABELS.factList}
          </Text>
        ) : null}
      </dd>
    </Fragment>
  );
}

/**
 * The facts (attributes) in the margin's grid, in the file's order, the catalog entry last as the
 * reader sees it, and Add a fact.
 */
export function FactsEditor({
  editing,
  catalog,
}: {
  editing: ProductEditing;
  /** The catalog entry row the reading page shows (the binding is not edited here). */
  catalog: ReactNode;
}) {
  const { attributes } = editing.draft;
  const keys = attributes.map(([key]) => key);
  return (
    <ProfileSection
      slot="product-attributes-edit"
      title={PRODUCT_EDIT_LABELS.facts}
    >
      {attributes.length === 0 && !catalog ? (
        <Text variant="caption" tone="muted">
          {PRODUCT_EDIT_LABELS.noFacts}
        </Text>
      ) : (
        <dl className={PROFILE_FACTS_GRID}>
          {attributes.map(([key, value]) => (
            <FactRow
              key={key}
              name={key}
              value={value}
              others={keys.filter((other) => other !== key)}
              editing={editing}
            />
          ))}
          {catalog}
        </dl>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn("-ms-2 self-start", PHONE_TARGET)}
        disabled={attributes.length >= PRODUCT_LIMITS.attributes}
        onClick={() => {
          const key = newAttributeKey(keys);
          editing.write((text) => productAttributeText(text, key, ""));
        }}
      >
        <Plus aria-hidden="true" />
        {PRODUCT_EDIT_LABELS.addFact}
      </Button>
    </ProfileSection>
  );
}

/** Opens the Move dialog for `folderId` into `destinationId` with the server's preview. */
async function moveFolder({
  folderId,
  name,
  currentFolderId,
  destinationId,
}: {
  folderId: string;
  name: string;
  currentFolderId: string | null;
  destinationId: string;
}) {
  try {
    const preview = await managedClient().previewMove(
      "folder",
      folderId,
      destinationId,
    );
    openAction({
      kind: "move",
      target: { kind: "folder", id: folderId, name, currentFolderId, preview },
    });
  } catch (error) {
    toast.error(moveErrorMessage(error));
  }
}

/**
 * The sub-products in edit mode, as the margin's rows (each its mark and name, a link as the
 * reader's): their order (the grip, written to `children`), each row's actions menu with Move out
 * of this product… (its folder moves to this product's parent folder) and Move here… (a product
 * folder the person picks moves into this one). Both are folder moves: the server writes both
 * products' `children` (contract §5), so they wait until every edit here is saved.
 */
export function SubproductsEditor({
  editing,
  shown,
}: {
  editing: ProductEditing;
  /** The direct sub-products the server reports (their names and folders). */
  shown: readonly ProductNode[];
}) {
  const folders = useKnownFolders();
  const parentId =
    folders.find((folder) => folder.id === editing.folderId)?.parentId ?? null;
  const order = childOrder(
    editing.draft.children,
    shown.map((child) => child.documentId),
  );
  const byId = new Map(shown.map((child) => [child.documentId, child]));
  const nameOf = (id: string) =>
    byId.get(id)?.name ?? PRODUCT_EDIT_LABELS.untitled;
  const waiting = !editing.settled;
  const moveHere = async () => {
    const chosen = await editing.pick("child");
    if (chosen === null) return;
    try {
      const { value } = await managedClient().getDocument(chosen);
      // The product itself, or a folder above it, cannot move into it.
      let at: string | null = editing.folderId;
      const seen = new Set<string>();
      while (at !== null && !seen.has(at)) {
        if (at === value.folderId) {
          toast.error(PRODUCT_EDIT_LABELS.moveSelf);
          return;
        }
        seen.add(at);
        at = folders.find((folder) => folder.id === at)?.parentId ?? null;
      }
      await moveFolder({
        folderId: value.folderId,
        name: value.title,
        currentFolderId:
          folders.find((folder) => folder.id === value.folderId)?.parentId ??
          null,
        destinationId: editing.folderId,
      });
    } catch (error) {
      toast.error(moveErrorMessage(error));
    }
  };
  return (
    <ProfileSection
      slot="product-subproducts-edit"
      title={PRODUCT_EDIT_LABELS.subproducts}
    >
      {order.length === 0 ? (
        <Text variant="caption" tone="muted">
          {PRODUCT_EDIT_LABELS.noSubproducts}
        </Text>
      ) : (
        <Organizer
          ids={order}
          label={PRODUCT_EDIT_LABELS.subproducts}
          nameOf={nameOf}
          variant="row"
          removable={false}
          onChange={(list) =>
            editing.write((text) => productListText(text, "children", list))
          }
          render={(id) => {
            const child = byId.get(id);
            return (
              <div className="flex min-w-0 items-center gap-2">
                <SurfaceLink
                  href={usedInHref(id)}
                  data-product={id}
                  withoutIcon
                  className={SUB_LINK}
                >
                  {child ? (
                    <ProfileGlyph
                      profile={{
                        // DG-338: the icon at the version the resolve names.
                        ...listedProductIcon(child),
                        kind: "product",
                        catalog: child.catalog,
                        iconCatalog: child.iconCatalog,
                      }}
                    />
                  ) : null}
                  <span className="min-w-0 flex-1 break-words">
                    {nameOf(id)}
                  </span>
                </SurfaceLink>
                {child ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={PRODUCT_EDIT_LABELS.subproductActions(
                          child.name,
                        )}
                        className="max-sm:size-11"
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        disabled={waiting || parentId === null}
                        onSelect={() =>
                          void moveFolder({
                            folderId: child.folderId,
                            name: child.name,
                            currentFolderId: editing.folderId,
                            destinationId: parentId!,
                          })
                        }
                      >
                        {PRODUCT_EDIT_LABELS.moveOut}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
            );
          }}
        />
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn("-ms-2 self-start", PHONE_TARGET)}
        disabled={waiting}
        onClick={() => void moveHere()}
      >
        <FolderInput aria-hidden="true" />
        {PRODUCT_EDIT_LABELS.moveHere}
      </Button>
      {waiting ? (
        <Text variant="caption" tone="muted">
          {PRODUCT_EDIT_LABELS.moveWaits}
        </Text>
      ) : null}
    </ProfileSection>
  );
}

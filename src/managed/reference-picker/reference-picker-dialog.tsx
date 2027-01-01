/**
 * DG-160: the reference picker dialog. Left: a search box with a kind filter and, under it, the
 * tree of what the person has (Recent, then the side bar's own tree: Personal, Shared with me,
 * Public and Catalog, owner report 2026-11-06, `picker-tree.ts`) or, while a query is typed,
 * the search results. Right: the preview of the
 * chosen part and its embed form (`PickPreview`). Insert hands the directive to the caller,
 * which writes it where the caret is (a node in the visual editor, a line in the source).
 * DG-195: the list and preview are `ReferencePickerPanel`, which the block editor's Replace step
 * shows inside its own dialog.
 *
 * DG-202: a fifth kind switch, Icons (owner 2026-10-27), turns the whole body into the catalog's
 * picture grid (`picker-icons.tsx`) with the vendor filter beside the search box and no preview;
 * the dialog names the chosen icon beside Insert, and a double-click or Enter on a tile inserts
 * it. Every catalog entry inserted from the picker leads its Icons view's Recent next time.
 *
 * DG-260 choose-only mode (`choose`): the picker answers the chosen workspace document itself
 * (`onChoose`) instead of a directive. It says "Choose", offers only the rule's kinds (no kind
 * filter, no catalog, no embed form) and, when the rule is locked to a folder, only that folder
 * and its sub-folders: one section, searched by title on the client. Without `choose` nothing
 * changes. Choosing a catalog entry (DG-259) or an icon (DG-286) moved to the search modal
 * (DG-516, `CatalogChooser`), and so did an identity that names catalog entries only.
 *
 * DG-485 (RS-38 contract 4 section 7): a question typed into the picker's field goes to the
 * search modal's insert mode (`SearchModal` with `insert`), which asks the server's reference
 * search with the target and the picker's rules (no self-reference, no cycle, the target's
 * kinds). The chosen item becomes the picker's own choice (`referenceChoice`) and is inserted
 * as the picker inserts it; a slide's "How it appears" (or a story's scene) still follows here.
 * The tree stays. The insert picker's Catalog and Icons views keep their own search (DG-516
 * recorded decision Q3, supervisor 2026-12-02).
 *
 * DG-524: an identity picker's typed question asks the same reference search itself, whole
 * documents of the kinds an identity names, with the element's document as `target`
 * (`searchIdentity`), and lists the answer in its own results; catalog entries stay local
 * (`catalogPicks`). A picker locked to a folder keeps its own search of its loaded list by
 * recorded decision (DG-524, supervisor 2026-12-02): that list is complete and exact, and
 * searching the words in its documents' text would need a lock argument on the reference
 * search.
 */
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  StatePanel,
  ToggleGroup,
  ToggleGroupItem,
  Tree,
  cn,
  useIsMobile,
  type TreeNode as BrandTreeNode,
} from "@elabs-ai/components-ui";
import {
  Folder,
  History,
  Lock,
  Plus,
  Search,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { CatalogEntry } from "../../catalog/catalog-entry";
import { catalogService, useCatalog } from "../../catalog/catalog-service";
import { IconVendorSelect, vendorLabels } from "../../catalog/icon-grid";
import {
  PHONE_SHEET_CLASS,
  REFERENCE_DIALOG_HEIGHT_CLASS,
  REFERENCE_STEPS_BELOW_PX,
  WIDE_DIALOG_CLASS,
} from "../../shell/dialog-sizes";
import { kindIcon } from "../asset-kinds";
import { NAV_LABELS } from "../nav-labels";
import { NAV_AREA_ICONS, navFolderIcon } from "../nav-tree";
import { PersonCardAvatar } from "../person-card";
import { ProfileGlyph } from "../profile/profile-picture";
import { useRecent } from "../recent-store";
import {
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
} from "../store";
import { ChoosePreview, type SceneChoice } from "./choose-preview";
import { listed, type Listed } from "../list-cut";
import { ListCutLine } from "../list-cut-line";
import {
  boundProducts,
  catalogPick,
  catalogPicks,
  chooseLists,
  defaultForm,
  formReady,
  directiveFor,
  failedPickerLists,
  identityChoice,
  identityOffers,
  identityRefusal,
  identityTree,
  IDENTITY_RULE,
  loadPickerLists,
  matchingPicks,
  PICKABLE,
  PICKER_EMPTY,
  pickerFailedDetail,
  pickerListsLoading,
  pickerSections,
  recentSection,
  listPicks,
  withProductCatalog,
  type ChooseRule,
  type ChosenPick,
  type WsPick,
  type DirectiveSpec,
  type EmbedForm,
  type KindFilter,
  type PartPick,
  type PickerListId,
  type PickerLists,
  type PickerReads,
  type TreeAction,
  type TreeNode,
  type TreeSection,
} from "./model";
import { PickPreview } from "./pick-preview";
import { navSections, openFolderId, type PickerNav } from "./picker-tree";
import { iconVendors, PickerIcons, useIconEntries } from "./picker-icons";
import { mentionReads, pickerReads } from "./reads";
import { insertedIcon, recentIcons, rememberIcon } from "./recent-icons";
import type { SearchReference } from "../guards";
import { useDocumentBrief } from "../../links/atlas-target";
import {
  identityResults,
  searchIdentity,
  type IdentityAnswer,
} from "./identity-search";
import { mentionSearcher } from "./mention";
import { SearchModal } from "../../shell/search-modal/search-modal";
import {
  choiceLine,
  choiceNeedsStep,
  referenceChoice,
  referenceKinds,
  type ReferenceRules,
} from "./reference-choice";

export const PICKER_LABELS = {
  title: "Insert a reference",
  description:
    "Choose a diagram, document, story, project, product or catalog entry to reference at the caret.",
  search: "Search by title, id or reference…",
  filter: "Kind",
  any: "All",
  diagram: "Diagrams",
  doc: "Documents",
  product: "Products",
  story: "Stories",
  project: "Projects",
  chart: "Charts",
  whiteboard: "Whiteboards",
  catalog: "Catalog",
  icons: "Icons",
  loading: "Loading what you have…",
  /** DG-524: an identity picker's typed question, while the reference search answers. */
  searching: "Looking for diagrams, components and catalog entries…",
  failed: "Could not load",
  retry: "Retry",
  empty: "Nothing here yet.",
  noResults: "Nothing matches.",
  nothingChosen: "Choose a part on the left to see it here.",
  insert: "Insert",
  /** DG-574: makes a chart of the document instead of choosing one. */
  newChart: "New chart",
  cancel: "Cancel",
  tree: "Parts",
  results: "Search results",
  /** DG-285 (RS-24): a narrow picker's two steps. */
  next: "Next",
  back: "Back",
  stepChoose: "Step 1 of 2: choose",
  stepConfigure: "Step 2 of 2: configure",
  /** DG-485: the insert mode's context chip when the target's title is not known (yet). */
  thisDocument: "this document",
} as const;

/** DG-485: the search modal's settings action is not offered in insert mode. */
const NO_SETTINGS = () => {};

/** DG-285: a narrow picker's step; a wide one shows both at once. */
export type PickerStep = "choose" | "configure";

/** DG-260: the words of a choose-only picker (the caller may name its title). */
export const CHOOSE_LABELS = {
  title: "Choose a document",
  description: "Choose a document you can read.",
  scopedDescription:
    "Only documents in this folder and the folders below it can be chosen.",
  search: "Search by title…",
  choose: "Choose",
} as const;

/** DG-286: the words of an identity picker (Change… on an element's identity). */
export const CHOOSE_REFERENCE_LABELS = {
  title: "Choose what this element is",
  description:
    "Choose a catalog component, a product or another diagram. Nothing changes until you save the element.",
  /** An identity that names catalog entries only, chosen in the search modal (DG-516). */
  entriesDescription:
    "Choose a catalog component. Nothing changes until you save the element.",
} as const;

/**
 * An identity picker (DG-286): catalog entries, diagrams, components and products; no documents,
 * icons or embed form. The chosen part goes to `onChoose`. An identity that names catalog entries
 * only is chosen in the search modal instead (DG-516, `CatalogChooser`).
 */
export interface ChooseReferenceOptions {
  title?: string;
  onChoose: (pick: PartPick) => void;
  /** Add node here… (concept §10): a first entry for a custom element, chosen at once. */
  blank?: BlankEntry;
}

/** An identity picker's first entry, for an element with no reference (DG-286 M5). */
export interface BlankEntry {
  label: string;
  detail: string;
  onChoose: () => void;
}

/** DG-540: the words of Edit reference… on a placed whiteboard. */
export const EDIT_REFERENCE_LABELS = {
  title: "Edit reference",
  description: "Choose what the document shows of this whiteboard.",
  save: "Save",
} as const;

/**
 * DG-540: Edit reference… on a placed reference (a whiteboard's figure menu): its preview and
 * embed form, without the list, opened on the form it is placed with. Save hands the new form to
 * `onSave`; the caller writes it into the placement it was opened for.
 */
export interface EditReferenceOptions {
  pick: PartPick;
  form: EmbedForm;
  onSave: (form: EmbedForm) => void;
}

/** A choose-only picker: what it offers, its title, and where the chosen document goes. */
export interface ChooseOptions extends ChooseRule {
  title?: string;
  /** DG-537: the caller's own words; each one left out is `CHOOSE_LABELS`'s. */
  labels?: { description?: string; search?: string; choose?: string };
  /**
   * DG-537: a document found in the search modal becomes the choice, with its preview and the
   * focus on the confirming button, instead of being chosen at once.
   */
  review?: boolean;
  /** DG-537: a story offers itself whole or one of its scenes; the answer's second value. */
  scenes?: boolean;
  /**
   * DG-537: only the scene of this story is chosen: nothing else is offered, and the choice
   * starts at `scene` (null: the whole story). With `scenes`.
   */
  story?: { pick: WsPick; scene: string | null };
  /** DG-537: a document became the choice; nothing is confirmed yet. */
  onSelect?: (pick: ChosenPick) => void;
  /** `scene` is the chosen scene's id with `scenes`; null is the whole document. */
  onChoose: (pick: ChosenPick, scene: string | null) => void;
}

/** A section's icon: Recent's, a locked folder's, and each side bar area's own. */
const SECTION_ICON: Record<TreeSection["id"], LucideIcon> = {
  recent: History,
  mine: Folder,
  ...NAV_AREA_ICONS,
};

const SEARCH_DEBOUNCE_MS = 200;

/** The kind switch's views: the kind filters, and the Icons grid (DG-202). */
type PickerView = KindFilter | "icons";
const PICKER_VIEWS: readonly PickerView[] = [
  "any",
  "diagram",
  "doc",
  "story",
  "project",
  "product",
  // DG-554: saved charts, placed in a document or on a slide by ::chart-asset.
  "chart",
  // DG-540: whiteboards, placed in a document by ::whiteboard (not on a slide).
  "whiteboard",
  "catalog",
  "icons",
];
/**
 * An identity picker's views (DG-286): no documents and no icons; products since the owner
 * report 2026-11-06 (a product names its catalog entry).
 */
const IDENTITY_VIEWS: readonly PickerView[] = [
  "any",
  "diagram",
  "product",
  "catalog",
];

/** The first form a pick is embedded with (the `@` menu inserts with it too). */
export { defaultForm };

/** Whether a form is complete enough to insert. */
export { formReady };

function pickKey(pick: PartPick): string {
  return pick.source === "ws" ? `ws:${pick.documentId}` : `catalog:${pick.ref}`;
}

/** A section's own row id. Its rows are scoped under it (`mine/ws:…`), so a part listed in two
 * sections (an own document that is also in the Library) still has one id per row. */
function sectionRowId(id: TreeSection["id"]): string {
  return `section:${id}`;
}

/** A part's icon: its kind's, from the one registry (DG-286); a catalog entry's for the catalog. */
export function pickIcon(pick: PartPick): LucideIcon {
  return kindIcon(pick.source === "catalog" ? "catalog-entry" : pick.kind);
}

function rowIcon(Icon: LucideIcon) {
  return <Icon className="size-4 text-muted-foreground" aria-hidden />;
}

/**
 * A row's detail text, display only (`data-row-detail`): a click on it selects the row. The
 * tree stops clicks in its accessory slot, which is made for buttons; src/index.css lets them
 * through when the slot holds this text alone (DG-359: a long entry path covered the row).
 */
function rowDetail(detail: string) {
  return (
    <span data-row-detail="" className="text-caption text-muted-foreground">
      {detail}
    </span>
  );
}

/**
 * A row's mark (owner report 2026-11-06: as the side bar draws it): an area's, a folder's (a
 * project's or product's own mark, Public/Projects and Public/Products their own), a group's,
 * else the part's kind's. A status or action row has none.
 */
function rowGlyph(node: TreeNode): ReactNode {
  const glyph = node.glyph;
  if (glyph?.kind === "area") return rowIcon(NAV_AREA_ICONS[glyph.area]);
  if (glyph?.kind === "group") return rowIcon(UsersRound);
  if (glyph?.kind === "folder") {
    const { profile, product } = glyph.folder;
    if (profile)
      return (
        <ProfileGlyph
          profile={{ ...profile, catalog: product?.catalog ?? null }}
        />
      );
    return rowIcon(navFolderIcon(glyph.folder) ?? Folder);
  }
  return node.pick ? rowIcon(pickIcon(node.pick)) : undefined;
}

/**
 * A row's name: its text, and read after it where the shared folder lives and why a part is not
 * offered; a restricted folder carries the side bar's lock.
 */
function rowLabel(node: TreeNode): ReactNode {
  if (!node.hint && !node.reason && !node.restricted) return node.label;
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <span className="truncate">{node.label}</span>
      {node.hint ? <span className="sr-only"> ({node.hint})</span> : null}
      {node.reason ? <span className="sr-only"> ({node.reason})</span> : null}
      {node.restricted ? (
        <Lock
          aria-label={NAV_LABELS.restricted}
          className="size-3.5 shrink-0"
        />
      ) : null}
    </span>
  );
}

/** A row's trailing content: why it is not offered or its kind, and a shared folder's owner. */
function rowAccessory(node: TreeNode): ReactNode {
  const text = node.reason ?? (node.children ? null : node.detail);
  if (!node.owner) return text ? rowDetail(text) : undefined;
  const { personal, ...person } = node.owner;
  return (
    <span className="inline-flex items-center gap-1">
      {text ? rowDetail(text) : null}
      {/* Owner rule 2026-10-27: a person shows with their avatar, as in the side bar. */}
      <PersonCardAvatar
        person={person}
        label={NAV_LABELS.ownerCard(person.name)}
        detail={
          personal ? NAV_LABELS.ownerCardPersonal : NAV_LABELS.ownerCardFolder
        }
      />
    </span>
  );
}

/** The tree's rows: the part behind each part row, each action row's action, each folder row's folder. */
export interface PickerRows {
  nodes: BrandTreeNode[];
  picks: Map<string, PartPick>;
  actions: Map<string, TreeAction>;
  folders: Map<string, string>;
}

function emptyRows(): PickerRows {
  return {
    nodes: [],
    picks: new Map(),
    actions: new Map(),
    folders: new Map(),
  };
}

/**
 * The picker's rows as brand `Tree` nodes, scoped under their section (`personal/folder:…`).
 * The document being edited is left out at any depth; a part listed twice in one section keeps
 * one id per row (`…~2`).
 */
function brandRows(
  nodes: readonly TreeNode[],
  scope: string,
  rows: PickerRows,
  selfId: string | null,
  taken: Set<string>,
): BrandTreeNode[] {
  return nodes
    .filter((node) => !(selfId && node.id === `ws:${selfId}`))
    .map((node) => {
      let id = `${scope}/${node.id}`;
      for (let n = 2; taken.has(id); n++) id = `${scope}/${node.id}~${n}`;
      taken.add(id);
      // DG-257: a disabled row (a sub-product's asset, an unlinked product) is shown, never picked.
      if (node.pick && !node.disabled) rows.picks.set(id, node.pick);
      if (node.action) rows.actions.set(id, node.action);
      if (node.folderId) rows.folders.set(id, node.folderId);
      const icon = rowGlyph(node);
      const accessory = rowAccessory(node);
      return {
        id,
        label: rowLabel(node),
        ...(icon ? { icon } : {}),
        ...(accessory ? { accessory } : {}),
        children: node.children
          ? brandRows(node.children, scope, rows, selfId, taken)
          : undefined,
        ...(node.disabled ? { disabled: true } : {}),
      };
    });
}

/**
 * The sections as one tree: each section is a top-level row (`section:personal`) that opens to
 * its rows, scoped by section (`personal/folder:…`, `personal/ws:…`). The document being edited
 * is never offered; an empty section opens to one disabled "Nothing here yet." row.
 */
export function sectionRows(
  sections: readonly TreeSection[],
  selfId: string | null,
): PickerRows {
  const rows = emptyRows();
  rows.nodes = sections.map((section) => {
    const id = sectionRowId(section.id);
    const children = brandRows(
      section.nodes,
      section.id,
      rows,
      selfId,
      new Set(),
    );
    return {
      id,
      label: section.label,
      icon: rowIcon(SECTION_ICON[section.id]),
      children:
        children.length === 0
          ? [{ id: `${id}/empty`, label: PICKER_EMPTY, disabled: true }]
          : children,
    };
  });
  return rows;
}

/**
 * Search results as a flat tree, one row per part (`ws:…`, `catalog:…`), the first one kept. A
 * part `refusal` names a reason for is shown with it and not offered.
 */
export function resultRows(
  results: readonly PartPick[],
  refusal?: (pick: PartPick) => string | null,
): PickerRows {
  const rows = emptyRows();
  const seen = new Set<string>();
  for (const item of results) {
    const id = pickKey(item);
    if (seen.has(id)) continue;
    seen.add(id);
    const reason = refusal?.(item) ?? null;
    if (!reason) rows.picks.set(id, item);
    rows.nodes.push({
      id,
      label: reason ? rowLabel({ id, label: item.title, reason }) : item.title,
      icon: rowIcon(pickIcon(item)),
      accessory: rowDetail(
        reason ?? (item.source === "catalog" ? item.name : item.kind),
      ),
      ...(reason ? { disabled: true } : {}),
    });
  }
  return rows;
}

/** What an action row does: the side bar's own Load more and Retry. */
function runTreeAction(action: TreeAction): void {
  const nav = managedNavActions;
  switch (action.kind) {
    case "more-documents":
      void nav.loadDocuments(action.folderId, true);
      return;
    case "retry-documents":
      nav.retryDocuments(action.folderId);
      return;
    case "more-folders":
      if (action.area === "personal") void nav.loadMorePersonal();
      else if (action.area === "shared") void nav.loadShared(true);
      else if (action.area === "public") void nav.loadMorePublic();
      else void nav.loadMoreCatalog();
      return;
    case "retry-area":
      if (action.area === "personal") void nav.loadPersonal();
      else if (action.area === "shared") void nav.loadShared();
      else if (action.area === "public") void nav.loadPublic();
      else void nav.loadCatalog();
      return;
  }
}

/** The sections the tree opens with: Recent and Personal. */
const PICKER_OPEN_SECTIONS = [sectionRowId("recent"), sectionRowId("personal")];

/**
 * DG-195: the picker's list and preview, without a dialog around them. The picker dialog holds
 * it, and so does the block editor's Replace step (the same list and preview inside the editor's
 * own dialog, never a second one). It loads when it mounts and stops its reads when it goes.
 * `onChoice` hears the directive the chosen part and its embed form make, or null while nothing
 * complete is chosen.
 */
export function ReferencePickerPanel({
  selfId,
  onChoice,
  expandedIds,
  onExpandedChange,
  choose,
  onChosen,
  onUse,
  onIcon,
  step,
  onPickState,
  identity,
  onPicked,
  onChooseNow,
  onFound,
  searchLabel: ownSearchLabel,
  scenes,
  slide = false,
}: {
  /** The document being edited; never offered. */
  selfId: string | null;
  onChoice: (spec: DirectiveSpec | null) => void;
  /** DG-224: the part goes on a presentation's slide: a diagram offers "How it appears". */
  slide?: boolean;
  /**
   * DG-286: an identity panel offers catalog entries, diagrams, components and products and
   * shows each part's preview without the embed form.
   */
  identity?: { blank?: BlankEntry };
  /** An identity panel's chosen part, or null while none is. */
  onPicked?: (pick: PartPick | null) => void;
  /** A double-click or Enter on an icon tile: insert it now (the dialog does; DG-202). */
  onUse?: (spec: DirectiveSpec) => void;
  /** The chosen icon's name while the Icons view shows, else null (DG-202). */
  onIcon?: (label: string | null) => void;
  /** DG-260: a choose-only panel offers this rule's documents and shows no embed form. */
  choose?: ChooseRule;
  /** A choose-only panel's chosen document (or entry), or null while none is. */
  onChosen?: (pick: ChosenPick | null) => void;
  /** DG-485: a choose-only panel's document chosen in the search modal: chosen now. */
  onChooseNow?: (pick: ChosenPick) => void;
  /** DG-537: without `onChooseNow`, the document found in the search modal is now the choice. */
  onFound?: () => void;
  /** DG-537: a choose-only panel's own name for its search field. */
  searchLabel?: string;
  /** DG-537: a choose-only panel's scene of the chosen story (null: the whole story). */
  scenes?: SceneChoice;
  /**
   * DG-285 (RS-24): a narrow holder shows one step at a time: the list (`choose`), then the
   * preview and settings (`configure`). Both stay mounted, so the query, the open folders and
   * the choice survive the switch. Absent: both side by side, as before.
   */
  step?: PickerStep;
  /** DG-285: whether the Icons view shows and whether anything is chosen, as they change. */
  onPickState?: (state: { icons: boolean; picked: boolean }) => void;
  /**
   * The tree's open rows, when the holder keeps them across openings (the picker dialog does,
   * as it did before the panel was split out); otherwise the panel keeps its own.
   */
  expandedIds?: string[];
  onExpandedChange?: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  // Kept as values, so a caller's new object each render does not load again.
  const identityOn = identity !== undefined;
  // DG-540: a slide places no whiteboard, so its picker shows no Whiteboards view.
  const views = identityOn
    ? IDENTITY_VIEWS
    : slide
      ? PICKER_VIEWS.filter((v) => v !== "whiteboard")
      : PICKER_VIEWS;
  const [view, setView] = useState<PickerView>("any");
  const filter: KindFilter = view === "icons" ? "any" : view;
  const icons = view === "icons";
  const [vendor, setVendor] = useState("all");
  // The icons this person inserted, read as the panel opens (DG-202).
  const [recentIconNames] = useState(recentIcons);
  const [lists, setLists] = useState<PickerLists>(() => pickerListsLoading());
  const recent = useRecent();
  const [ownExpanded, setOwnExpanded] =
    useState<string[]>(PICKER_OPEN_SECTIONS);
  const expanded = expandedIds ?? ownExpanded;
  const setExpanded = onExpandedChange ?? setOwnExpanded;
  const [results, setResults] = useState<Listed<PartPick> | null>(null);
  const [pick, setPick] = useState<PartPick | null>(null);
  const [form, setForm] = useState<EmbedForm>({ form: "catalog" });
  // One read source for the search and the full lists.
  const reads = useMemo<PickerReads>(pickerReads, []);
  const iconEntries = useIconEntries(reads, icons);
  const catalog = useCatalog();
  const { roots, labels } = catalog;
  const vendorNames = useMemo(
    () => vendorLabels({ roots, labels }),
    [roots, labels],
  );
  // A choose-only picker's rule, kept by value so a caller's new object each render does not
  // load again (DG-260).
  const kindsKey = choose ? choose.kinds.join(" ") : null;
  const scopeId = choose?.scope?.folderId ?? null;
  const scopeLabel = choose?.scope?.label ?? null;
  const rule = useMemo<ChooseRule | null>(
    () =>
      kindsKey === null
        ? null
        : {
            kinds: kindsKey ? kindsKey.split(" ") : [],
            ...(scopeId !== null
              ? { scope: { folderId: scopeId, label: scopeLabel ?? "" } }
              : {}),
          },
    [kindsKey, scopeId, scopeLabel],
  );
  // A picker that searches its own loaded list: a locked one.
  const localSearch = Boolean(rule?.scope);
  // Only a picker locked to a folder reads a list itself (DG-260); every other one shows the side
  // bar's areas from the navigation state (owner report 2026-11-06).
  const active = useMemo<readonly PickerListId[]>(
    () => (!rule ? [] : chooseLists(rule)),
    [rule],
  );
  // The side bar's areas show (and load) unless the picker is locked.
  const navOn = !rule?.scope;
  // Catalog entries are listed by the insert and identity pickers, never a choose-only one.
  const entriesOn = !rule;
  // An identity panel's workspace lists and Recent hold diagrams, components and products only.
  const listRule = rule ?? (identityOn ? IDENTITY_RULE : null);
  const personalNav = useManagedNav((state) => state.personal);
  const sharedNav = useManagedNav((state) => state.shared);
  const publicNav = useManagedNav((state) => state.public);
  const catalogNav = useManagedNav((state) => state.catalog);
  const documents = useManagedNav((state) => state.documents);
  const known = useKnownFolders();
  // The areas load as the side bar loads them (it may not be mounted, on a phone or a page
  // without it), and every folder is asked for once, for the folder nesting and the products.
  useEffect(() => {
    if (!navOn) return;
    const state = managedNavStore.get();
    if (state.personal.status === "idle") void managedNavActions.loadPersonal();
    if (state.shared.status === "idle") void managedNavActions.loadShared();
    if (state.public.status === "idle") void managedNavActions.loadPublic();
    if (state.catalog.status === "idle") void managedNavActions.loadCatalog();
    void managedNavActions.loadIndex();
  }, [navOn]);
  useEffect(() => {
    if (entriesOn) void catalogService.ready().catch(() => {});
  }, [entriesOn]);
  // This opening: aborted when the panel goes, with the load under way; that ends its timer
  // and its reads, and the title reads.
  const opening = useRef<AbortController | null>(null);
  // The load under way (the first, or a Retry): aborted by the next one and by the close.
  const loading = useRef<AbortController | null>(null);
  const load = useCallback(
    (ids: readonly PickerListId[]) => {
      loading.current?.abort();
      const controller = new AbortController();
      loading.current = controller;
      setLists((from) => pickerListsLoading(ids, from));
      void loadPickerLists(
        reads,
        controller.signal,
        (id, list) => {
          if (!controller.signal.aborted)
            setLists((from) => ({ ...from, [id]: list }));
        },
        { lists: ids, ...(listRule ? { choose: listRule } : {}) },
      );
    },
    [reads, listRule],
  );
  // The full lists load in the background; the recent items show at once, and each list as soon
  // as it answers (production loading fault, UI/UX review 2026-10-24). Lists that have not
  // answered in time offer Retry, which asks again for those only.
  useEffect(() => {
    const controller = new AbortController();
    opening.current = controller;
    load(active);
    return () => {
      controller.abort();
      loading.current?.abort();
      opening.current = null;
      loading.current = null;
    };
  }, [load, active]);
  // DG-524: an identity picker's typed question, answered by the reference search and the local
  // catalog (`searchIdentity`): debounced, each new question aborting the one before, an older
  // answer never replacing a newer question's, given up at the picker's deadline.
  const identityTyped =
    identityOn && filter !== "catalog" && query.trim() !== "";
  const identityReads = useMemo(mentionReads, []);
  // Each answer carries the searcher that asked it: one for another kind view (or document) is
  // never this one's, not even for the render before the effects below run.
  const [identityAnswer, setIdentityAnswer] = useState<
    (IdentityAnswer & { from: unknown }) | null
  >(null);
  const identitySearcher = useMemo(() => {
    const searcher = mentionSearcher(
      (text, signal) =>
        searchIdentity(identityReads, text, signal, {
          selfId,
          filter,
        }),
      (answer) => setIdentityAnswer({ ...answer, from: searcher }),
    );
    return searcher;
  }, [identityReads, selfId, filter]);
  useEffect(() => () => identitySearcher.stop(), [identitySearcher]);
  useEffect(() => {
    // A cleared question forgets its answer: typed again, it is asked afresh, shown loading.
    if (!identityTyped) setIdentityAnswer(null);
    identitySearcher.ask(identityTyped ? query : null);
  }, [identitySearcher, identityTyped, query]);
  useEffect(() => {
    // A locked picker searches its own loaded tree (`scopedResults`).
    if (localSearch) return;
    if (icons || (!query.trim() && filter === "any")) {
      setResults(null);
      return;
    }
    // DG-485: an unlocked choose-only picker's question goes to the search modal, and so does
    // the insert picker's (`handsOver`); DG-524: an identity picker's to the reference search
    // (`identitySearcher`). Left here: a kind view with nothing typed, or the Catalog view.
    if (rule || (filter !== "catalog" && query.trim() !== "")) {
      setResults(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      // The Catalog views search the catalog here (DG-524), never on the server.
      const found: Promise<Listed<PartPick>> =
        filter === "catalog"
          ? Promise.resolve()
              .then(() => reads.catalog(controller.signal))
              .then(
                (choices) => catalogPicks(choices, query),
                () => [],
              )
          : listPicks(
              reads,
              filter,
              controller.signal,
              selfId ?? undefined,
            ).then((found) =>
              identityOn
                ? listed(found.filter(identityOffers), found.cut)
                : found,
            );
      void found.then((found) => {
        if (!controller.signal.aborted) setResults(found);
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, filter, icons, reads, selfId, rule, localSearch, identityOn]);
  // The caller hears the complete choice (or none) whenever it changes.
  const choiceRef = useRef(onChoice);
  choiceRef.current = onChoice;
  useEffect(() => {
    choiceRef.current(
      pick && formReady(form) ? directiveFor(pick, form) : null,
    );
  }, [pick, form]);
  // Choose-only: the chosen workspace document goes back to the caller as it is.
  const chosen: ChosenPick | null = rule && pick?.source === "ws" ? pick : null;
  const chosenRef = useRef(onChosen);
  chosenRef.current = onChosen;
  useEffect(() => {
    chosenRef.current?.(chosen);
  }, [chosen]);
  // DG-286: an identity panel hears the chosen part as it is.
  const pickedRef = useRef(onPicked);
  pickedRef.current = onPicked;
  useEffect(() => {
    pickedRef.current?.(pick);
  }, [pick]);
  // The Icons view names its chosen icon to the dialog.
  const chosenIcon = icons && pick?.source === "catalog" ? pick.title : null;
  const iconRef = useRef(onIcon);
  iconRef.current = onIcon;
  useEffect(() => {
    iconRef.current?.(chosenIcon);
  }, [chosenIcon]);
  // DG-285: the holder hears whether its Next can go on, and whether steps apply at all.
  const picked = pick !== null;
  const pickStateRef = useRef(onPickState);
  pickStateRef.current = onPickState;
  useEffect(() => {
    pickStateRef.current?.({ icons, picked });
  }, [icons, picked]);
  const stepped = step !== undefined && !icons;
  const t = PICKER_LABELS;
  const failed = failedPickerLists(lists).filter((id) => active.includes(id));
  const stillLoading = active.some((id) => lists[id].status === "loading");
  // Each product file's catalog entry: an identity picker names a product by it.
  const bound = useMemo(
    () =>
      identityOn
        ? boundProducts([...catalog.entries.values()], known)
        : new Map<string, string>(),
    [identityOn, catalog.entries, known],
  );
  // The side bar's areas (owner report 2026-11-06).
  const nav = useMemo<PickerNav>(
    () => ({
      personal: personalNav,
      shared: sharedNav,
      public: publicNav,
      catalog: catalogNav,
      documents,
    }),
    [personalNav, sharedNav, publicNav, catalogNav, documents],
  );
  const areas = useMemo((): TreeSection[] => {
    if (!navOn) return [];
    const all = [...catalog.entries.values()];
    const sections = navSections(nav, {
      kinds: listRule?.kinds ?? PICKABLE,
      known,
      ...(entriesOn
        ? {
            catalog: {
              entries: all,
              layout: { folders: catalog.folders, roots, labels },
              loaded: catalog.loaded,
            },
          }
        : {}),
    });
    return identityOn
      ? sections.map((section) => ({
          ...section,
          nodes: identityTree(section.nodes, bound),
        }))
      : sections;
  }, [
    nav,
    navOn,
    entriesOn,
    listRule,
    known,
    catalog.entries,
    catalog.folders,
    catalog.loaded,
    roots,
    labels,
    identityOn,
    bound,
  ]);
  // The tree's rows are memoised: `Tree` reconciles its own copy whenever `nodes` changes.
  const sectionTree = useMemo(() => {
    const recentPart = localSearch
      ? recentSection([], selfId)
      : recentSection(recent, selfId, listRule?.kinds);
    const recentShown = identityOn
      ? { ...recentPart, nodes: identityTree(recentPart.nodes, bound) }
      : recentPart;
    const sections = [...pickerSections(recentShown, lists), ...areas];
    return sections.length > 0 ? sectionRows(sections, selfId) : null;
  }, [recent, lists, areas, selfId, listRule, localSearch, identityOn, bound]);
  // An open folder's documents load as the side bar's do when it opens (the area's own row
  // opens its root's).
  const rootIds = {
    ...(personalNav.area?.status === "ready"
      ? { personal: personalNav.area.root.id }
      : {}),
    ...(publicNav.area?.status === "ready"
      ? { public: publicNav.area.root.id }
      : {}),
    ...(catalogNav.area?.status === "ready"
      ? { catalog: catalogNav.area.root.id }
      : {}),
  };
  const rootKey = `${rootIds.personal ?? ""} ${rootIds.public ?? ""} ${rootIds.catalog ?? ""}`;
  useEffect(() => {
    if (!navOn) return;
    const [personal, publicRoot, catalogRoot] = rootKey.split(" ");
    const roots = {
      ...(personal ? { personal } : {}),
      ...(publicRoot ? { public: publicRoot } : {}),
      ...(catalogRoot ? { catalog: catalogRoot } : {}),
    };
    const loaded = managedNavStore.get().documents;
    for (const id of expanded) {
      const folderId = sectionTree?.folders.get(id) ?? openFolderId(id, roots);
      if (folderId && !loaded[folderId])
        void managedNavActions.loadDocuments(folderId);
    }
  }, [navOn, expanded, rootKey, sectionTree]);
  // A locked picker's search: the titles of its loaded folder tree, the edited one left out.
  const scopedResults = useMemo((): PartPick[] | null => {
    if (!localSearch || !query.trim()) return null;
    const mine = lists.mine;
    const nodes = mine.status === "ready" ? mine.section.nodes : [];
    return matchingPicks(nodes, query).filter(
      (pick) => pick.documentId !== selfId,
    );
  }, [localSearch, query, lists, selfId]);
  const identityShown = identityTyped
    ? identityResults(
        query,
        identityAnswer?.from === identitySearcher ? identityAnswer : null,
      )
    : null;
  const shownResults: Listed<PartPick> | null = localSearch
    ? scopedResults
    : identityShown
      ? identityShown.status === "loading"
        ? null
        : identityShown.found
      : results;
  // Said once, in the result area: the identity search is still looking, or did not answer.
  const searchStatus = identityShown?.status ?? "ready";
  // A list shown with nothing typed that stopped before its end (`list-cut.ts`).
  const resultsCut = !query.trim() && shownResults?.cut;
  // An identity picker's results: each product with its catalog entry, one without it refused.
  const resultTree = useMemo(
    () =>
      shownResults
        ? identityOn
          ? resultRows(
              shownResults.map((pick) => withProductCatalog(pick, bound)),
              identityRefusal,
            )
          : resultRows(shownResults)
        : null,
    [shownResults, identityOn, bound],
  );
  const select = (next: PartPick) => {
    setPick(next);
    setForm(defaultForm(next, { slide }));
  };
  // Into or out of the Icons view, nothing stays chosen: its preview is hidden there.
  const switchView = (next: PickerView) => {
    if ((next === "icons") !== icons) setPick(null);
    // DG-485: a view whose question the search modal answers starts with an empty field.
    if (!identityOn && !localSearch && next !== "icons" && next !== "catalog")
      setQuery("");
    setView(next);
  };
  const useIcon = (entry: CatalogEntry) => {
    const next = catalogPick(entry);
    select(next);
    onUse?.(directiveFor(next, defaultForm(next)));
  };
  const selected = pick ? pickKey(pick) : null;
  const selectedRows = (picks: Map<string, PartPick>): string[] =>
    selected === null
      ? []
      : [...picks]
          .filter(([, part]) => pickKey(part) === selected)
          .map(([id]) => id);
  // A folder, owner, vendor or section only opens and closes; a part row is picked; Load more and
  // Retry do what they do in the side bar.
  const pickRow = (rows: PickerRows) => (ids: string[]) => {
    const id = ids[0];
    if (id === undefined) return;
    const action = rows.actions.get(id);
    if (action) {
      runTreeAction(action);
      return;
    }
    const part = rows.picks.get(id);
    if (part) select(part);
  };
  const searchLabel = rule
    ? (ownSearchLabel ?? CHOOSE_LABELS.search)
    : t.search;
  // DG-485: the views whose question the search modal answers (insert mode): every workspace
  // view of the insert picker and of an unlocked choose-only one. The catalog and icon views
  // and an identity picker search on here (catalog entries are no
  // workspace parts); so does a locked one: its tree offers no document of a product folder
  // below its own (DG-257), which the server's folder filter cannot say.
  const handsOver =
    !icons && !identityOn && !localSearch && filter !== "catalog";
  const [handover, setHandover] = useState<string | null>(null);
  const targetTitle = useDocumentBrief(selfId)?.title ?? t.thisDocument;
  const rules: ReferenceRules = {
    ...(selfId ? { target: selfId } : {}),
    kinds: referenceKinds(filter, rule),
    ...(slide ? { slide: true } : {}),
    ...(rule ? { wholeOnly: true } : {}),
  };
  // The found item as the picker's own choice: inserted now when it needs nothing more, else
  // chosen here with its next step showing (how a diagram appears on a slide, a story's scene).
  const chooseFound = (item: SearchReference) => {
    setHandover(null);
    const found = referenceChoice(item, { slide });
    if (!found) return;
    if (rule) {
      if (onChooseNow) onChooseNow(found.pick);
      else {
        select(found.pick);
        onFound?.();
      }
      return;
    }
    setPick(found.pick);
    setForm(found.form);
    if (onUse && !choiceNeedsStep(found))
      onUse(directiveFor(found.pick, found.form));
  };
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-4",
        icons || stepped ? null : "md:flex-row",
      )}
      data-slot="reference-picker-panel"
      data-view={view}
      data-step={stepped ? step : undefined}
    >
      <div
        className={cn(
          "flex min-h-0 w-full flex-col gap-2",
          icons ? null : stepped ? null : "md:w-2/5",
          stepped && step === "configure" && "hidden",
        )}
        data-slot="reference-step-choose"
      >
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              autoFocus
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={handsOver ? "" : query}
              onChange={(event) => {
                const next = event.target.value;
                if (handsOver) {
                  if (next.trim()) setHandover(next);
                } else setQuery(next);
              }}
              className="ps-8"
              data-slot="reference-search"
              data-hands-over={handsOver ? "" : undefined}
            />
            {handover !== null ? (
              <SearchModal
                onOpenSettings={NO_SETTINGS}
                insert={{
                  mode: "reference",
                  target: { title: targetTitle },
                  rules,
                  ...(rule ? { choose: true } : {}),
                  query: handover,
                  lineOf: (item) => {
                    const found = referenceChoice(item, { slide });
                    return found ? choiceLine(found) : null;
                  },
                  onChoose: chooseFound,
                  onClose: () => setHandover(null),
                }}
              />
            ) : null}
          </div>
          {icons && iconEntries.status === "ready" ? (
            <IconVendorSelect
              value={vendor}
              onChange={setVendor}
              vendors={iconVendors(iconEntries.entries)}
              labels={vendorNames}
            />
          ) : null}
        </div>
        {rule || views.length < 2 ? null : (
          // Eight kinds are wider than the list's two-fifths column (and a phone's sheet): the
          // switch wraps inside its column, or its last segments (Catalog, Icons) sit under the
          // preview pane, which takes their clicks.
          <ToggleGroup
            type="single"
            size="sm"
            variant="segmented"
            className="max-w-full flex-wrap self-start"
            data-slot="reference-kind-switch"
            aria-label={t.filter}
            value={view}
            onValueChange={(value) => {
              if (value) switchView(value as PickerView);
            }}
          >
            {views.map((id) => (
              <ToggleGroupItem key={id} value={id} data-filter={id}>
                {t[id]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border p-1">
          {identity?.blank ? (
            <Button
              type="button"
              variant="ghost"
              className="mb-1 h-auto w-full justify-start gap-2 px-2 py-1.5 text-start"
              data-slot="reference-blank"
              onClick={identity.blank.onChoose}
            >
              <Plus aria-hidden className="size-4 shrink-0" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{identity.blank.label}</span>
                <span className="truncate text-caption text-muted-foreground">
                  {identity.blank.detail}
                </span>
              </span>
            </Button>
          ) : null}
          {icons ? (
            <PickerIcons
              icons={iconEntries}
              recent={recentIconNames}
              vendor={vendor}
              query={query}
              selected={pick?.source === "catalog" ? pick.name : null}
              onSelect={(entry) => select(catalogPick(entry))}
              onActivate={useIcon}
            />
          ) : searchStatus === "loading" ? (
            <div data-slot="reference-search-loading">
              <StatePanel kind="loading" title={t.searching} />
            </div>
          ) : resultTree ? (
            <>
              {resultTree.nodes.length === 0 ? (
                // A cut list says so below, never that nothing matches.
                searchStatus === "failed" || resultsCut ? null : (
                  <StatePanel kind="empty" title={t.noResults} />
                )
              ) : (
                <Tree
                  // The tree keeps the row Tab reaches from its first rows; a new result set
                  // starts it afresh, so Tab still reaches a row once the search narrows.
                  key={resultTree.nodes.map((node) => node.id).join(" ")}
                  aria-label={t.results}
                  data-slot="reference-results"
                  nodes={resultTree.nodes}
                  selectionMode="single"
                  selectedIds={selectedRows(resultTree.picks)}
                  onSelectionChange={pickRow(resultTree)}
                  scrollSelectionIntoView
                />
              )}
              {searchStatus === "failed" ? (
                <div data-slot="reference-search-failed">
                  <StatePanel kind="error" title={t.failed} />
                </div>
              ) : null}
            </>
          ) : (
            <>
              {sectionTree ? (
                <Tree
                  aria-label={t.tree}
                  data-slot="reference-tree"
                  nodes={sectionTree.nodes}
                  selectionMode="single"
                  selectedIds={selectedRows(sectionTree.picks)}
                  onSelectionChange={pickRow(sectionTree)}
                  expandedIds={expanded}
                  onExpandedChange={setExpanded}
                  scrollSelectionIntoView
                />
              ) : null}
              {stillLoading ? (
                <div data-slot="reference-lists-loading">
                  <StatePanel kind="loading" title={t.loading} />
                </div>
              ) : null}
              {failed.length > 0 ? (
                <div
                  data-slot="reference-lists-failed"
                  data-failed={failed.join(" ")}
                >
                  <StatePanel
                    kind="error"
                    title={t.failed}
                    description={pickerFailedDetail(failed)}
                    actions={
                      <Button
                        type="button"
                        onClick={() => load(failed)}
                        data-slot="reference-lists-retry"
                      >
                        {t.retry}
                      </Button>
                    }
                  />
                </div>
              ) : null}
            </>
          )}
          {icons ? null : <ListCutLine cut={resultsCut} />}
        </div>
      </div>
      {icons ? null : (
        <div
          className={cn(
            "flex min-h-0 w-full flex-col",
            stepped ? (step === "choose" ? "hidden" : "flex-1") : "md:w-3/5",
          )}
          data-slot="reference-step-configure"
        >
          {rule ? (
            chosen ? (
              <ChoosePreview pick={chosen} scenes={scenes} />
            ) : (
              <StatePanel kind="empty" title={t.nothingChosen} />
            )
          ) : pick ? (
            <PickPreview
              pick={pick}
              form={form}
              onForm={setForm}
              formless={identityOn}
              slide={slide}
            />
          ) : (
            <StatePanel kind="empty" title={t.nothingChosen} />
          )}
        </div>
      )}
    </div>
  );
}

export function ReferencePickerDialog({
  open,
  selfId,
  onClose,
  onCloseAutoFocus,
  onInsert,
  onNewChart,
  choose,
  chooseReference,
  edit,
  slide = false,
}: {
  open: boolean;
  /** The document being edited; never offered. */
  selfId: string | null;
  onClose: () => void;
  /**
   * DG-537: where the focus goes once the dialog has closed (`preventDefault` and focus). Left to
   * itself the dialog gives it to its trigger, and this one has none.
   */
  onCloseAutoFocus?: (event: Event) => void;
  /** DG-224: inserting into a presentation's slide: a diagram offers "How it appears". */
  slide?: boolean;
} & (
  | {
      onInsert: (spec: DirectiveSpec) => void;
      /**
       * DG-574: the document has no fitting chart yet: make one. The caller closes this dialog
       * and opens the new chart's. Absent: no New chart entry.
       */
      onNewChart?: () => void;
      choose?: undefined;
      chooseReference?: undefined;
      edit?: undefined;
    }
  | {
      onInsert?: undefined;
      onNewChart?: undefined;
      choose: ChooseOptions;
      chooseReference?: undefined;
      edit?: undefined;
    }
  | {
      onInsert?: undefined;
      onNewChart?: undefined;
      choose?: undefined;
      chooseReference: ChooseReferenceOptions;
      edit?: undefined;
    }
  | {
      onInsert?: undefined;
      onNewChart?: undefined;
      choose?: undefined;
      chooseReference?: undefined;
      edit: EditReferenceOptions;
    }
)) {
  const [choice, setChoice] = useState<DirectiveSpec | null>(null);
  const [chosen, setChosen] = useState<ChosenPick | null>(null);
  const [icon, setIcon] = useState<string | null>(null);
  // DG-285 (RS-24): below 800 px the picker shows Choose, then Configure; the first choice
  // never commits, and Next only moves on.
  const narrow = useIsMobile(REFERENCE_STEPS_BELOW_PX);
  const [step, setStep] = useState<PickerStep>("choose");
  const [pickState, setPickState] = useState({ icons: false, picked: false });
  const stepped = narrow && !pickState.icons && !choose?.story && !edit;
  // DG-540: the form Edit reference… holds; null until the person changes it.
  const [editForm, setEditForm] = useState<EmbedForm | null>(null);
  const edited = editForm ?? edit?.form ?? null;
  const content = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const goTo = (next: PickerStep) => {
    moved.current = true;
    setStep(next);
  };
  // A step change hands focus to the step shown: its first control, or the chosen row.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const box = content.current;
    if (!box) return;
    const target =
      step === "configure"
        ? box.querySelector<HTMLElement>(
            '[data-slot="reference-step-configure"] :is(button, input, textarea, [role="radio"][tabindex="0"], [tabindex="0"]):not([disabled])',
          )
        : (box.querySelector<HTMLElement>(
            '[data-slot="reference-step-choose"] [role="treeitem"][aria-selected="true"]',
          ) ??
          box.querySelector<HTMLElement>('[data-slot="reference-search"]'));
    target?.focus();
  }, [step]);
  const [part, setPart] = useState<PartPick | null>(null);
  // DG-537: the scene chosen of one story; another story starts whole again.
  const story = choose?.story;
  const [sceneOf, setSceneOf] = useState<{
    id: string;
    scene: string | null;
  } | null>(null);
  const picked = story?.pick ?? chosen;
  const pickedId = picked?.source === "ws" ? picked.documentId : null;
  const scene =
    sceneOf && sceneOf.id === pickedId ? sceneOf.scene : (story?.scene ?? null);
  const scenes: SceneChoice | undefined = choose?.scenes
    ? {
        scene,
        onScene: (next) =>
          setSceneOf(pickedId ? { id: pickedId, scene: next } : null),
      }
    : undefined;
  // DG-537 (`review`): after the search modal has gone and handed the focus back, the button that
  // confirms takes it: Enter confirms what was found.
  const [found, setFound] = useState(0);
  useEffect(() => {
    if (found === 0) return;
    const timer = setTimeout(() =>
      content.current
        ?.querySelector<HTMLElement>('[data-slot="reference-choose"]')
        ?.focus(),
    );
    return () => clearTimeout(timer);
  }, [found]);
  // The folders opened in the tree stay open the next time the dialog opens.
  const [expanded, setExpanded] = useState<string[]>(PICKER_OPEN_SECTIONS);
  const t = PICKER_LABELS;
  // The panel is the dialog's content: it mounts on open and goes, with its state, on close.
  const close = () => {
    setChoice(null);
    setChosen(null);
    setIcon(null);
    setStep("choose");
    setPart(null);
    setSceneOf(null);
    setFound(0);
    setEditForm(null);
    onClose();
  };
  const insertSpec = (spec: DirectiveSpec) => {
    if (!onInsert) return;
    const used = insertedIcon(spec);
    if (used) rememberIcon(used);
    onInsert(spec);
    close();
  };
  const insert = () => {
    if (choice) insertSpec(choice);
  };
  const confirm = () => {
    if (!picked || !choose) return;
    choose.onChoose(picked, scene);
    close();
  };
  const save = () => {
    if (!edit || !edited || !formReady(edited)) return;
    edit.onSave(edited);
    close();
  };
  // DG-286: the chosen part goes to the caller as the element's identity.
  const confirmPart = () => {
    if (!part || !chooseReference) return;
    // A product is named by its catalog entry (owner report 2026-11-06).
    chooseReference.onChoose(identityChoice(part));
    close();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        ref={content}
        className={cn(
          WIDE_DIALOG_CLASS,
          REFERENCE_DIALOG_HEIGHT_CLASS,
          PHONE_SHEET_CLASS,
        )}
        data-slot="reference-picker"
        data-step={stepped ? step : undefined}
        data-mode={
          choose
            ? "choose"
            : chooseReference
              ? "choose-reference"
              : edit
                ? "edit"
                : undefined
        }
      >
        <DialogHeader>
          <DialogTitle>
            {choose
              ? (choose.title ?? CHOOSE_LABELS.title)
              : chooseReference
                ? (chooseReference.title ?? CHOOSE_REFERENCE_LABELS.title)
                : edit
                  ? EDIT_REFERENCE_LABELS.title
                  : t.title}
          </DialogTitle>
          <DialogDescription>
            {choose
              ? (choose.labels?.description ??
                (choose.scope
                  ? CHOOSE_LABELS.scopedDescription
                  : CHOOSE_LABELS.description))
              : chooseReference
                ? CHOOSE_REFERENCE_LABELS.description
                : edit
                  ? EDIT_REFERENCE_LABELS.description
                  : t.description}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex min-h-0 flex-1 flex-col">
          {story ? (
            <div
              className="flex min-h-0 flex-1 flex-col"
              data-slot="reference-step-configure"
            >
              <ChoosePreview pick={story.pick} scenes={scenes} />
            </div>
          ) : edit && edited ? (
            <div
              className="flex min-h-0 flex-1 flex-col overflow-y-auto"
              data-slot="reference-step-configure"
            >
              <PickPreview
                pick={edit.pick}
                form={edited}
                onForm={setEditForm}
              />
            </div>
          ) : (
            <ReferencePickerPanel
              selfId={selfId}
              onChoice={setChoice}
              expandedIds={expanded}
              onExpandedChange={setExpanded}
              onPickState={setPickState}
              {...(stepped ? { step } : {})}
              {...(choose
                ? {
                    choose,
                    onChosen: (pick: ChosenPick | null) => {
                      setChosen(pick);
                      if (pick) choose.onSelect?.(pick);
                    },
                    scenes,
                    searchLabel: choose.labels?.search,
                    ...(choose.review
                      ? {
                          onFound: () => {
                            if (narrow) setStep("configure");
                            setFound((n) => n + 1);
                          },
                        }
                      : {
                          onChooseNow: (pick: ChosenPick) => {
                            choose.onChoose(pick, null);
                            close();
                          },
                        }),
                  }
                : chooseReference
                  ? {
                      identity: {
                        blank: chooseReference.blank && {
                          ...chooseReference.blank,
                          onChoose: () => {
                            chooseReference.blank?.onChoose();
                            close();
                          },
                        },
                      },
                      onPicked: setPart,
                    }
                  : { onUse: insertSpec, onIcon: setIcon, slide })}
            />
          )}
        </DialogBody>
        <DialogFooter>
          {onNewChart && !(stepped && step === "configure") ? (
            <Button
              type="button"
              variant="secondary"
              className={stepped ? undefined : "sm:me-auto"}
              onClick={onNewChart}
              data-slot="reference-new-chart"
            >
              <Plus aria-hidden="true" />
              {t.newChart}
            </Button>
          ) : null}
          {icon ? (
            <span
              className="min-w-0 self-center truncate text-caption text-muted-foreground"
              data-slot="reference-chosen-icon"
            >
              {icon}
            </span>
          ) : null}
          {stepped ? (
            <span
              className="min-w-0 self-center truncate text-caption text-muted-foreground sm:me-auto"
              data-slot="reference-step-label"
            >
              {step === "choose" ? t.stepChoose : t.stepConfigure}
            </span>
          ) : null}
          {stepped && step === "configure" ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => goTo("choose")}
              data-slot="reference-back"
            >
              {t.back}
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={close}>
              {t.cancel}
            </Button>
          )}
          {stepped && step === "choose" ? (
            <Button
              type="button"
              onClick={() => goTo("configure")}
              disabled={!pickState.picked}
              data-slot="reference-next"
            >
              {t.next}
            </Button>
          ) : choose ? (
            <Button
              type="button"
              onClick={confirm}
              disabled={!picked}
              data-slot="reference-choose"
            >
              {choose.labels?.choose ?? CHOOSE_LABELS.choose}
            </Button>
          ) : chooseReference ? (
            <Button
              type="button"
              onClick={confirmPart}
              disabled={!part}
              data-slot="reference-choose"
            >
              {CHOOSE_LABELS.choose}
            </Button>
          ) : edit ? (
            <Button
              type="button"
              onClick={save}
              disabled={!edited || !formReady(edited)}
              data-slot="reference-save"
            >
              {EDIT_REFERENCE_LABELS.save}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={insert}
              disabled={!choice}
              data-slot="reference-insert"
            >
              {t.insert}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

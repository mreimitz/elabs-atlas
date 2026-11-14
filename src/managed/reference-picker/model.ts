/**
 * DG-160: the reference picker's model, apart from React and the dialog. It builds the tree the
 * dialog shows from the reads the app already has (the person's folders and documents, the
 * library, the catalog), runs a search through the same candidates the source completion
 * offers (`loadCandidates`), and turns the person's choice (a part and an embed form) into the
 * directive the document gets. The server decides what each read returns; nothing is filtered
 * here for permission.
 */
import type { CatalogEntry } from "../../catalog/catalog-entry";
import {
  catalogRoots,
  type CatalogHierarchy,
} from "../../../server/catalog-hierarchy.mjs";
import { naturalCompare } from "../../spec/natural-order";
import type { ManagedClient } from "../client";
import type { DocumentKind, ManagedDocument, ManagedFolder } from "../guards";
import { searchHosted, searchText } from "../full-text-search";
import { NAV_AREA_LABELS, type NavAreaId } from "../nav-tree";
import { productFromEntryAllowed } from "../product/product-create";
import {
  loadCandidates,
  type Candidate,
  type ReferenceReads,
  type Want,
} from "../authoring/items";

/** A pickable part: a workspace document (a diagram, a component, a document) or a catalog entry. */
export type PartPick =
  | {
      source: "ws";
      documentId: string;
      title: string;
      kind: DocumentKind;
      /** A library item's current publication; absent for the person's own documents. */
      publicationId?: string;
      /**
       * A product file's catalog entry (`catalog/<vendor>/<key>`, `Folder.product.catalog`), or
       * null when it names none yet: an identity picker writes the entry for a product.
       */
      catalog?: string | null;
    }
  | { source: "catalog"; ref: string; title: string; name: string };

/** A row's mark beside its name: an area's, a folder's (as the side bar draws it), a group's. */
export type TreeGlyph =
  | { kind: "area"; area: NavAreaId }
  | {
      kind: "folder";
      folder: Pick<ManagedFolder, "profile" | "slot" | "product">;
    }
  | { kind: "group" };

/** What a row that is no part does when it is chosen (the side bar's own rows). */
export type TreeAction =
  | { kind: "more-documents"; folderId: string }
  | { kind: "retry-documents"; folderId: string }
  | { kind: "more-folders"; area: NavAreaId }
  | { kind: "retry-area"; area: NavAreaId };

export interface TreeNode {
  id: string;
  label: string;
  /** A folder, vendor or pack opens to its children; a part is picked. */
  children?: TreeNode[];
  pick?: PartPick;
  /** The part's kind for the row's detail (a folder has none). */
  detail?: string;
  /**
   * DG-257: shown but not offered (a sub-product's asset in a product's locked picker,
   * RS-22 §3: a parent cannot use a child's asset).
   */
  disabled?: boolean;
  /** Why a part is shown but not offered (an unlinked product in an identity picker). */
  reason?: string;
  /** A managed folder's row: its documents load when it opens. */
  folderId?: string;
  /** The row's mark, when it is no part's (a part's is its kind's). */
  glyph?: TreeGlyph;
  /** A colleague's shared folder: its owner, shown with their avatar (issue #26). */
  owner?: { subjectId: string | null; name: string; personal: boolean };
  /** A restricted folder (the side bar's lock). */
  restricted?: boolean;
  /** Where a shared folder lives ("in Alice's Personal"), read after its name. */
  hint?: string;
  /** A row that loads more, or tries again, instead of being picked. */
  action?: TreeAction;
}

export interface TreeSection {
  /**
   * Recent, then the side bar's areas (owner report 2026-11-06); `mine` is the one section of a
   * picker locked to a folder (DG-260).
   */
  id: "recent" | NavAreaId | "mine";
  label: string;
  nodes: TreeNode[];
}

export const PICKER_SECTION_LABELS = {
  recent: "Recent",
  ...NAV_AREA_LABELS,
  mine: "My documents",
} as const;

/** An open folder or section with nothing the picker offers in it. */
export const PICKER_EMPTY = "Nothing here yet.";

export const KIND_DETAIL: Readonly<Record<DocumentKind, string>> = {
  diagram: "Diagram",
  component: "Component",
  doc: "Document",
  "catalog-entry": "Catalog entry",
  image: "Image",
  story: "Story",
  "story-template": "Story template",
  project: "Project",
  product: "Product",
  theme: "Theme",
  "document-design": "Document design",
};

/**
 * The kinds a `ws/` pick may have in the picker (images are not embeddable parts). DG-261: a
 * project file is embedded as its card or its name (`::project`). DG-258: a product file as its
 * card, its icon or its name (`::product`). DG-224 (S23): a story as one of its scenes
 * (`::scene`) or a section's scenes (`::section`).
 */
export const PICKABLE: readonly DocumentKind[] = [
  "diagram",
  "component",
  "doc",
  "project",
  "product",
  "story",
];

/**
 * The kinds a list offers: the embeddable parts by default; a choose-only picker
 * (`ChooseRule`) names its own. A kind the client does not know yet matches nothing.
 */
type Kinds = readonly string[];

/**
 * The page size the dialog lists with. The server refuses a page larger than 100 (owner report
 * 2026-10-18: at 200 every list was refused and the tree's own sections stayed empty).
 */
export const PICKER_PAGE_LIMIT = 100;

function byLabel(a: { label: string }, b: { label: string }): number {
  return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
}

/** The person's folders and documents as a tree; documents outside any listed folder go last. */
export function mineTree(
  folders: readonly ManagedFolder[],
  documents: readonly ManagedDocument[],
  kinds: Kinds = PICKABLE,
): TreeNode[] {
  const byParent = new Map<string | null, ManagedFolder[]>();
  for (const folder of folders) {
    const list = byParent.get(folder.parentId) ?? [];
    list.push(folder);
    byParent.set(folder.parentId, list);
  }
  const docsByFolder = new Map<string, ManagedDocument[]>();
  const listed = new Set<string>();
  for (const document of documents) {
    if (!kinds.includes(document.kind) || listed.has(document.id)) continue;
    listed.add(document.id);
    const list = docsByFolder.get(document.folderId) ?? [];
    list.push(document);
    docsByFolder.set(document.folderId, list);
  }
  const known = new Set(folders.map((folder) => folder.id));
  const seen = new Set<string>();
  const build = (parentId: string | null, depth: number): TreeNode[] => {
    if (depth > 12) return [];
    const nodes: TreeNode[] = (byParent.get(parentId) ?? [])
      .filter((folder) => !seen.has(folder.id) && seen.add(folder.id))
      .sort((a, b) => byLabel({ label: a.name }, { label: b.name }))
      .map((folder) => ({
        id: `folder:${folder.id}`,
        label: folder.ownerDisplay
          ? `${folder.name} (${folder.ownerDisplay})`
          : folder.name,
        children: [
          ...build(folder.id, depth + 1),
          ...documentNodes(docsByFolder.get(folder.id) ?? []),
        ],
      }));
    return nodes;
  };
  const roots = build(null, 0);
  const loose = [...docsByFolder.entries()]
    .filter(([folderId]) => !known.has(folderId))
    .flatMap(([, list]) => list);
  return [...roots, ...documentNodes(loose)];
}

function documentNodes(documents: readonly ManagedDocument[]): TreeNode[] {
  return [...documents]
    .sort((a, b) => byLabel({ label: a.title }, { label: b.title }))
    .map((document) => ({
      id: `ws:${document.id}`,
      label: document.title,
      detail: KIND_DETAIL[document.kind],
      pick: {
        source: "ws",
        documentId: document.id,
        title: document.title,
        kind: document.kind,
      },
    }));
}

/** `catalog/<pack>/<entry>` with 2-9 segments, never the icon-only vendor. */
const CATALOG_REF = /^catalog(?:\/[a-z0-9][a-z0-9-]*){2,9}$/;

/** The catalog entries a `catalog/` reference can name: never the icon-only vendor. */
export function pickableCatalogEntries(
  entries: readonly CatalogEntry[],
): CatalogEntry[] {
  return entries.filter(
    (entry) =>
      entry.vendor !== "lucide" && CATALOG_REF.test(`catalog/${entry.name}`),
  );
}

/**
 * The pick a catalog entry stands for, wherever it is chosen (the tree, the search results, the
 * Icons view, DG-202): so each inserts the same directive.
 */
export function catalogPick(
  entry: Pick<CatalogEntry, "name" | "label">,
): PartPick {
  return {
    source: "catalog",
    ref: `catalog/${entry.name}`,
    title: entry.label,
    name: entry.name,
  };
}

/**
 * The catalog's folder layout, as the side bar's catalog tree reads it (`useCatalog`): each folder
 * path's name, the top-level roots and the vendors' names.
 */
export interface CatalogLayout {
  folders: Readonly<Record<string, string>>;
  roots?: CatalogHierarchy["roots"];
  labels?: Readonly<Record<string, string>>;
}

/**
 * The catalog's entries in the side bar's catalog tree (owner report 2026-11-06): its top-level
 * roots in their order (a vendor, or a group root holding the other vendors), each vendor's
 * folders by name in natural order, and each entry in its folder (`CatalogEntry.folder`). Without
 * a layout the folders are the entries' own paths. A folder holding no entry offered is left out.
 */
export function catalogTree(
  entries: readonly CatalogEntry[],
  layout?: CatalogLayout,
): TreeNode[] {
  const pickable = pickableCatalogEntries(entries);
  const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
  const folders = new Map<string, string>(
    Object.entries(layout?.folders ?? {}),
  );
  const labels = layout?.labels ?? {};
  const placed = new Map<string, CatalogEntry[]>();
  for (const entry of pickable) {
    const vendor = entry.vendor;
    let path = entry.folder ?? parentOf(entry.name);
    if (!layout)
      for (let at = path; at.includes("/"); at = parentOf(at))
        if (!folders.has(at))
          folders.set(at, at.slice(at.lastIndexOf("/") + 1));
    // A folder the layout does not know: its nearest known parent, else the vendor.
    while (path !== vendor && !folders.has(path) && path.includes("/"))
      path = parentOf(path);
    if (path.split("/")[0] !== vendor) path = vendor;
    const list = placed.get(path) ?? [];
    list.push(entry);
    placed.set(path, list);
  }
  const holds = new Map<string, boolean>();
  const anyBelow = (path: string): boolean => {
    const known = holds.get(path);
    if (known !== undefined) return known;
    const found =
      (placed.get(path)?.length ?? 0) > 0 ||
      [...folders.keys()].some(
        (child) => parentOf(child) === path && anyBelow(child),
      );
    holds.set(path, found);
    return found;
  };
  const entryNodes = (list: readonly CatalogEntry[]): TreeNode[] =>
    [...list]
      .sort((a, b) => naturalCompare(a.label, b.label))
      .map((entry) => ({
        id: `catalog:${entry.name}`,
        label: entry.label,
        detail: entry.name,
        pick: catalogPick(entry),
      }));
  const row = (path: string): TreeNode => {
    const vendor = path.split("/")[0]!;
    const children = [...folders.keys()]
      .filter((child) => parentOf(child) === path && anyBelow(child))
      .sort((a, b) => naturalCompare(folders.get(a)!, folders.get(b)!));
    return {
      id: path === vendor ? `vendor:${vendor}` : `catalog-folder:${path}`,
      label: folders.get(path) ?? labels[vendor] ?? vendor,
      glyph: { kind: "folder", folder: {} },
      children: [...children.map(row), ...entryNodes(placed.get(path) ?? [])],
    };
  };
  const vendors = new Set(pickable.map((entry) => entry.vendor));
  return catalogRoots({ roots: layout?.roots ?? [], labels }, vendors).flatMap(
    (root): TreeNode[] => {
      if (!root.group) return anyBelow(root.id) ? [row(root.id)] : [];
      const inside = root.vendors.filter(anyBelow);
      return inside.length === 0
        ? []
        : [
            {
              id: `catalog-group:${root.id}`,
              label: root.label,
              glyph: { kind: "folder", folder: {} },
              children: inside.map(row),
            },
          ];
    },
  );
}

/** The pick a search candidate stands for. */
export function pickOf(candidate: Candidate): PartPick {
  return candidate.source === "ws"
    ? {
        source: "ws",
        documentId: candidate.documentId,
        title: candidate.title,
        kind: candidate.kind,
      }
    : {
        source: "catalog",
        ref: candidate.ref,
        title: candidate.title,
        name: candidate.name,
      };
}

export type KindFilter =
  "any" | "diagram" | "doc" | "story" | "project" | "product" | "catalog";

/**
 * The completion's `want` for a filter: diagrams (and components), documents, product files
 * (DG-256), the catalog, all.
 */
export function wantOf(filter: KindFilter): Want {
  switch (filter) {
    case "diagram":
      return "diagram";
    case "doc":
      return "include";
    case "product":
      return "product";
    case "story":
      return "presentation";
    case "project":
      return "project";
    case "catalog":
      return "catalog";
    default:
      return "any";
  }
}

/** Search results as picks, through the completion's candidate reads. */
export async function searchPicks(
  reads: ReferenceReads,
  filter: KindFilter,
  query: string,
  signal: AbortSignal,
  selfId?: string,
): Promise<PartPick[]> {
  const found = await loadCandidates(
    reads,
    wantOf(filter),
    query,
    signal,
    selfId,
  );
  return found
    .filter((candidate) =>
      filter === "story" || filter === "project"
        ? candidate.source === "ws" && candidate.kind === filter
        : true,
    )
    .map(pickOf);
}

/**
 * DG-224 (P16): how a diagram appears on a slide, the presentation picker's "How it appears"
 * step, in the order it offers them. `figure` and `live` write `::diagram`; `stepping` and
 * `expand` walk the diagram's story and write `::story{step=all}`.
 */
export const SLIDE_APPEARANCES = [
  "figure",
  "stepping",
  "expand",
  "live",
] as const;
export type SlideAppearance = (typeof SLIDE_APPEARANCES)[number];

/** Where the picker inserts: a document's body, or a presentation's slide (DG-224). */
export interface PickContext {
  slide?: boolean;
}

/** How a `ws/` diagram or document is embedded. */
export type EmbedForm =
  | { form: "figure"; lens: "technical" | "visual"; caption?: string }
  | { form: "story"; step?: string }
  | { form: "element"; node: string }
  | { form: "include"; section?: string }
  | { form: "catalog" }
  /** DG-261: a project file as its card (the default) or as its name, a link to its page. */
  | { form: "project"; show: "card" | "name" }
  /** DG-258: a product file as its card (the default), its icon or its name. */
  | { form: "product"; show: "card" | "icon" | "name" }
  /** DG-224: a diagram on a slide, as one of the four appearances. */
  | { form: "slide"; mode: SlideAppearance; lens: "technical" | "visual" }
  /** DG-224 (S23): one scene of a story (`scene` empty until one is chosen). */
  | { form: "scene"; scene: string }
  /** DG-224 (S23): a story section's scenes; without `section` the default route's. */
  | { form: "section"; section?: string };

export interface DirectiveSpec {
  name: string;
  attributes: Record<string, string>;
}

/** The directive for a pick and a form: the body's own grammar, every value quoted. */
export function directiveFor(pick: PartPick, form: EmbedForm): DirectiveSpec {
  if (pick.source === "catalog")
    return { name: "catalog", attributes: { ref: pick.ref } };
  const ref = `ws/${pick.documentId}`;
  switch (form.form) {
    case "figure":
      return {
        name: "diagram",
        attributes: {
          ref,
          ...(form.lens === "visual" ? { lens: "visual" } : {}),
          ...(form.caption?.trim() ? { caption: form.caption.trim() } : {}),
        },
      };
    case "story":
      return {
        name: "story",
        attributes: { ref, ...(form.step ? { step: form.step } : {}) },
      };
    case "element":
      return { name: "element", attributes: { ref, node: form.node } };
    case "include":
      return {
        name: "include",
        attributes: { ref, ...(form.section ? { section: form.section } : {}) },
      };
    case "project":
      // The card is the default `show`, so it is left out as a technical lens is.
      return {
        name: "project",
        attributes: { ref, ...(form.show === "name" ? { show: "name" } : {}) },
      };
    case "product":
      return {
        name: "product",
        attributes: {
          ref,
          ...(form.show !== "card" ? { show: form.show } : {}),
        },
      };
    case "scene":
      return { name: "scene", attributes: { ref, scene: form.scene } };
    case "section":
      return {
        name: "section",
        attributes: { ref, ...(form.section ? { section: form.section } : {}) },
      };
    case "slide": {
      // Every mode is written, as the presentation dialect reads it (contract section 6).
      const lens: Record<string, string> =
        form.lens === "visual" ? { lens: "visual" } : {};
      return form.mode === "figure" || form.mode === "live"
        ? { name: "diagram", attributes: { ref, mode: form.mode, ...lens } }
        : {
            name: "story",
            attributes: { ref, step: "all", mode: form.mode, ...lens },
          };
    }
    default:
      return { name: "catalog", attributes: { ref } };
  }
}

/**
 * A leaf directive's attribute value as the visual editor's serializer writes it
 * (`mdast-util-directive`): a quote and a line break become hexadecimal character references
 * (`&#x22;`, `&#xA;`, `&#xD;`), nothing else is escaped. Source and Visual inserts so write the
 * same bytes, and a document saved from either mode does not change on the next visual save.
 */
const attributeValue = (value: string): string =>
  value.replace(
    /["\n\r]/g,
    (char) => `&#x${char.charCodeAt(0).toString(16).toUpperCase()};`,
  );

/** The directive line as the grammar reads it: `::name{key="value" …}` (a quote becomes `&#x22;`). */
export function directiveLine(spec: DirectiveSpec): string {
  const attributes = Object.entries(spec.attributes)
    .map(([key, value]) => `${key}="${attributeValue(value)}"`)
    .join(" ");
  return attributes ? `::${spec.name}{${attributes}}` : `::${spec.name}`;
}

/** The forms a pick offers, in the order the dialog shows them. */
export function formsFor(
  pick: PartPick,
  context: PickContext = {},
): EmbedForm["form"][] {
  if (pick.source === "catalog") return ["catalog"];
  if (pick.kind === "project") return ["project"];
  if (pick.kind === "product") return ["product"];
  if (pick.kind === "doc") return ["include"];
  // DG-224 (S23): a story is embedded as a section of it (by default its default route, which
  // needs no choice, so the `@` menu inserts it whole) or as one scene. A slide places one scene:
  // the presentation compiler draws `::scene` as a figure and has no `::section`.
  if (pick.kind === "story")
    return context.slide ? ["scene"] : ["section", "scene"];
  // DG-224: on a slide a diagram is placed by how it appears, not by directive.
  return context.slide ? ["slide"] : ["figure", "story", "element"];
}

/** Whether a form is complete enough to insert. */
export function formReady(form: EmbedForm): boolean {
  if (form.form === "element") return form.node.trim() !== "";
  // DG-224 (S23): a scene part names its scene.
  if (form.form === "scene") return form.scene.trim() !== "";
  return true;
}

/** The first form a pick is embedded with: a diagram's technical figure, a document's include. */
export function defaultForm(
  pick: PartPick,
  context: PickContext = {},
): EmbedForm {
  const [first] = formsFor(pick, context);
  switch (first) {
    case "slide":
      return { form: "slide", mode: "figure", lens: "technical" };
    case "figure":
      return { form: "figure", lens: "technical" };
    case "include":
      return { form: "include" };
    case "scene":
      return { form: "scene", scene: "" };
    case "section":
      return { form: "section" };
    case "project":
      return { form: "project", show: "card" };
    case "product":
      return { form: "product", show: "card" };
    default:
      return { form: "catalog" };
  }
}

/** The reads the picker needs of the client. */
export type PickerClient = Pick<
  ManagedClient,
  "listFolders" | "listDocuments" | "listLibrary" | "searchDocuments"
>;

/**
 * What the dialog reads, once: the search (`searchPicks`) and the full lists (`loadPickerLists`)
 * go through the same client and the same catalog source.
 */
export interface PickerReads extends ReferenceReads {
  client: PickerClient;
  /** The catalog entries; a load that is given up aborts `signal`. */
  catalog(signal?: AbortSignal): Promise<readonly CatalogEntry[]>;
}

/**
 * Production loading fault (UI/UX review 2026-10-24, [70] and [103]): the dialog waited for
 * every page of every list before it showed anything, and a list that never answered kept it
 * on "Loading what you have…". The recently opened parts now show at once from what this tab
 * already knows, each full list shows as soon as it answers, and a list that has not finished
 * (all its pages) this long after the load started fails on its own.
 */
export const PICKER_LOAD_TIMEOUT_MS = 8000;

/** The timers a load waits with; tests move them by hand. */
export interface PickerTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const browserTimers: PickerTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * The full lists a picker reads itself: only a picker locked to a folder (DG-260) reads one, its
 * folder's sub-tree. Every other picker shows the side bar's areas (`navSections`), which load as
 * the side bar's do.
 */
export type PickerListId = "mine";
export const PICKER_LISTS: readonly PickerListId[] = ["mine"];

/** One full list: still loading, loaded, or not answered in time. */
export type PickerList =
  | { status: "loading" }
  | { status: "ready"; section: TreeSection }
  | { status: "failed" };

export type PickerLists = Record<PickerListId, PickerList>;

/** `ids` loading (every list by default); the others as they are in `from`. */
export function pickerListsLoading(
  ids: readonly PickerListId[] = PICKER_LISTS,
  from?: PickerLists,
): PickerLists {
  const lists = {} as PickerLists;
  for (const id of PICKER_LISTS)
    lists[id] = ids.includes(id) || !from ? { status: "loading" } : from[id];
  return lists;
}

/** The lists that did not answer in time, in the tree's order. */
export function failedPickerLists(lists: PickerLists): PickerListId[] {
  return PICKER_LISTS.filter((id) => lists[id].status === "failed");
}

/** One short sentence naming the lists that did not answer: "My documents did not …". */
export function pickerFailedDetail(ids: readonly PickerListId[]): string {
  const names = PICKER_LISTS.filter((id) => ids.includes(id)).map(
    (id) => PICKER_SECTION_LABELS[id],
  );
  const named =
    names.length > 1
      ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
      : (names[0] ?? "");
  return `${named} did not answer in time.`;
}

/** A recently opened document, as the recent list records it. */
export interface PickerRecent {
  id: string;
  kind: DocumentKind;
  title?: string;
}

/** The Recent section: recently opened parts with a known title, newest first, never `selfId`. */
export function recentSection(
  recent: readonly PickerRecent[],
  selfId: string | null,
  kinds: Kinds = PICKABLE,
): TreeSection {
  return {
    id: "recent",
    label: PICKER_SECTION_LABELS.recent,
    nodes: recent
      .filter(
        (item): item is PickerRecent & { title: string } =>
          kinds.includes(item.kind) &&
          item.id !== selfId &&
          typeof item.title === "string" &&
          item.title !== "",
      )
      .map((item) => ({
        id: `ws:${item.id}`,
        label: item.title,
        detail: KIND_DETAIL[item.kind],
        pick: {
          source: "ws",
          documentId: item.id,
          title: item.title,
          kind: item.kind,
        },
      })),
  };
}

/**
 * Ask for the title of each recent part this tab does not know yet (after a reload): pickable
 * kinds only, never `selfId`, each at most once per opening (`asked`), so never more requests
 * than the recent list is long. `read` is `readManagedDocument`, which takes a reader's
 * publication too and forgets a document that is gone or refused, so it is not asked again.
 */
export function askRecentTitles(
  recent: readonly PickerRecent[],
  {
    selfId,
    asked,
    signal,
    read,
    kinds = PICKABLE,
  }: {
    selfId: string | null;
    asked: Set<string>;
    signal: AbortSignal;
    read: (id: string, signal: AbortSignal) => Promise<unknown>;
    /** The kinds the picker offers (a choose-only picker's own). */
    kinds?: Kinds;
  },
): void {
  for (const item of recent) {
    if (signal.aborted) return;
    if (
      !kinds.includes(item.kind) ||
      item.title ||
      item.id === selfId ||
      asked.has(item.id)
    )
      continue;
    asked.add(item.id);
    void read(item.id, signal).catch(() => {});
  }
}

/** The sections the tree shows: Recent first (when it has any), then the lists that answered. */
export function pickerSections(
  recent: TreeSection,
  lists: PickerLists,
): TreeSection[] {
  const sections = recent.nodes.length > 0 ? [recent] : [];
  for (const id of PICKER_LISTS) {
    const list = lists[id];
    if (list.status === "ready") sections.push(list.section);
  }
  return sections;
}

async function listAll<T>(
  page: (
    cursor: string | null,
  ) => Promise<{ items: T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i++) {
    const answer = await page(cursor);
    out.push(...answer.items);
    if (!answer.nextCursor || out.length >= PICKER_PAGE_LIMIT * 5) break;
    cursor = answer.nextCursor;
  }
  return out;
}

/**
 * One full list's section: a locked picker's folder sub-tree (`readScoped`). A read the server
 * refuses leaves its part empty, as before.
 */
async function readList(
  reads: PickerReads,
  id: PickerListId,
  signal: AbortSignal,
  choose?: ChooseRule,
): Promise<TreeSection> {
  const kinds = choose?.kinds ?? PICKABLE;
  return {
    id,
    label: choose?.scope?.label ?? PICKER_SECTION_LABELS.mine,
    nodes: choose?.scope
      ? await readScoped(reads.client, choose.scope.folderId, kinds, signal)
      : [],
  };
}

/**
 * Load the full lists `lists` (by default the ones `choose` reads, `chooseLists`; none without a
 * rule, since the side bar's areas stand for them) in parallel and report each one through
 * `onList` as it answers. A list that has not finished `timeoutMs` after the load started (all
 * its pages) is reported "failed" and its reads are aborted; the others go on. The one timer is
 * cleared once every list settled or `signal` aborts; after an abort nothing is reported. The
 * returned promise resolves when the load ended.
 */
export function loadPickerLists(
  reads: PickerReads,
  signal: AbortSignal,
  onList: (id: PickerListId, list: PickerList) => void,
  {
    choose,
    lists = choose ? chooseLists(choose) : [],
    timers = browserTimers,
    timeoutMs = PICKER_LOAD_TIMEOUT_MS,
  }: {
    lists?: readonly PickerListId[];
    timers?: PickerTimers;
    timeoutMs?: number;
    /** A choose-only picker's rule (DG-260): its kinds, and the folder it is locked to. */
    choose?: ChooseRule;
  } = {},
): Promise<void> {
  if (signal.aborted || lists.length === 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const pending = new Map(
      lists.map((id) => [id, new AbortController()] as const),
    );
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      timers.clear(deadline);
      signal.removeEventListener("abort", aborted);
      for (const reading of pending.values()) reading.abort();
      pending.clear();
      resolve();
    };
    const aborted = () => end();
    signal.addEventListener("abort", aborted, { once: true });
    const deadline = timers.set(() => {
      const late = [...pending.keys()];
      for (const id of late) pending.get(id)?.abort();
      pending.clear();
      for (const id of late) onList(id, { status: "failed" });
      end();
    }, timeoutMs);
    for (const [id, reading] of pending)
      void readList(reads, id, reading.signal, choose).then(
        (section) => {
          // Too late: the list failed already, or the load was aborted.
          if (ended || !pending.delete(id)) return;
          onList(id, { status: "ready", section });
          if (pending.size === 0) end();
        },
        () => {
          if (ended || !pending.delete(id)) return;
          onList(id, { status: "failed" });
          if (pending.size === 0) end();
        },
      );
  });
}

// ── DG-286: identity mode ──────────────────────────────────────────────────────────────────

/**
 * What an element's identity may name (concept §7.3): a catalog entry, and, where the element
 * takes a `ws/` reference, a workspace diagram or component, or a product (owner report
 * 2026-11-06), which the element names by its catalog entry; never a document, project or icon.
 */
export const IDENTITY_KINDS: readonly DocumentKind[] = [
  "diagram",
  "component",
  "product",
];

/** The rule an identity picker's workspace lists and Recent section load with. */
export const IDENTITY_RULE: ChooseRule = { kinds: IDENTITY_KINDS };

/** Why a product is listed but cannot be an element's identity: it names no catalog entry. */
export const PRODUCT_NOT_LINKED = "Not linked to a catalog entry yet";

/**
 * Whether an identity picker offers `pick` (`workspace`: diagrams, components and products too;
 * a product only once it names its catalog entry, `identityRefusal`).
 */
export function identityOffers(pick: PartPick, workspace: boolean): boolean {
  if (pick.source === "catalog") return true;
  return workspace && IDENTITY_KINDS.includes(pick.kind);
}

/**
 * Each product's catalog entry, by the product file's id: from the catalog (`CatalogEntry.product`,
 * the Public product bound to an entry) and from the product folders the person can see
 * (`Folder.product.catalog`). The dialect has no `ws/` reference to a product, so an element
 * names a product by its entry (`catalog/<vendor>/<key>`).
 */
export function boundProducts(
  entries: readonly Pick<CatalogEntry, "name" | "product">[],
  folders: readonly Pick<ManagedFolder, "profile" | "product">[],
): Map<string, string> {
  const bound = new Map<string, string>();
  for (const folder of folders)
    if (folder.profile?.kind === "product" && folder.product?.catalog)
      bound.set(folder.profile.documentId, folder.product.catalog);
  for (const entry of entries)
    if (entry.product && !bound.has(entry.product.documentId))
      bound.set(entry.product.documentId, `catalog/${entry.name}`);
  return bound;
}

/** `pick` with its product's catalog entry, where `bound` knows it and the pick does not. */
export function withProductCatalog(
  pick: PartPick,
  bound: ReadonlyMap<string, string>,
): PartPick {
  if (pick.source !== "ws" || pick.kind !== "product" || pick.catalog)
    return pick;
  return { ...pick, catalog: bound.get(pick.documentId) ?? null };
}

/** Why an identity picker shows `pick` but does not offer it; null when it offers it. */
export function identityRefusal(pick: PartPick): string | null {
  return pick.source === "ws" && pick.kind === "product" && !pick.catalog
    ? PRODUCT_NOT_LINKED
    : null;
}

/**
 * An identity picker's tree: every product carries its catalog entry; a product that names none
 * is shown with the reason and not offered (a product with sub-products still opens to them).
 */
export function identityTree(
  nodes: readonly TreeNode[],
  bound: ReadonlyMap<string, string>,
): TreeNode[] {
  return nodes.map((node) => {
    const children = node.children
      ? identityTree(node.children, bound)
      : undefined;
    const pick = node.pick ? withProductCatalog(node.pick, bound) : undefined;
    const reason = pick ? identityRefusal(pick) : null;
    const next: TreeNode = {
      ...node,
      ...(children ? { children } : {}),
      ...(pick ? { pick } : {}),
    };
    if (!reason) return next;
    if (children && children.length > 0) {
      const { pick: _refused, ...rest } = next;
      return { ...rest, reason };
    }
    return { ...next, disabled: true, reason };
  });
}

/**
 * What an element's identity is for a pick: a product names its catalog entry (the entry's pick,
 * titled as the product); every other part is itself.
 */
export function identityChoice(pick: PartPick): PartPick {
  if (pick.source !== "ws" || pick.kind !== "product" || !pick.catalog)
    return pick;
  return {
    source: "catalog",
    ref: pick.catalog,
    title: pick.title,
    name: pick.catalog.replace(/^catalog\//, ""),
  };
}

/**
 * The `ref` an element writes for a pick: the catalog path (a product's entry for a product), or
 * `ws/<document id>`.
 */
export function referenceOfPick(pick: PartPick): string {
  const chosen = identityChoice(pick);
  return chosen.source === "catalog" ? chosen.ref : `ws/${chosen.documentId}`;
}

// ── DG-260: choose-only mode ────────────────────────────────────────────────────────────────

/**
 * What a choose-only picker offers (a profile page's logo, gallery, About document, products,
 * related): workspace documents of `kinds` the person can read, never a catalog entry, and,
 * with `scope`, only those in one folder and its sub-folders (RS-23 §2 "below the folder"). The
 * server still checks every reference when the file is saved; this only keeps the list honest.
 */
export interface ChooseRule {
  /** The document kinds that may be chosen; a kind the client does not know yet matches nothing. */
  kinds: readonly string[];
  /** Lock the picker to this folder and its sub-folders; `label` names the one section shown. */
  scope?: { folderId: string; label: string };
  /**
   * DG-259: choose a catalog entry instead of a document: a vendor's own entry that no product
   * is made from yet (`productFromEntryAllowed`), from the Catalog section alone; `kinds` and
   * `scope` are then unused.
   */
  catalog?: true;
}

/** A workspace pick: what a choose-only picker answers with, unless it chooses an entry. */
export type WsPick = Extract<PartPick, { source: "ws" }>;

/** A catalog entry pick: what a catalog choose-only picker answers with (DG-259). */
export type CatalogPick = Extract<PartPick, { source: "catalog" }>;

/** What a choose-only picker answers with. */
export type ChosenPick = WsPick | CatalogPick;

/**
 * The full lists a choose-only picker reads itself: the locked folder alone; none otherwise (the
 * side bar's areas, or the Catalog alone when it chooses an entry).
 */
export function chooseLists(rule: ChooseRule): PickerListId[] {
  return rule.scope && !rule.catalog ? ["mine"] : [];
}

/** DG-259: the entries a catalog choose-only picker offers. */
export function choosableCatalogEntries(
  entries: readonly CatalogEntry[],
): CatalogEntry[] {
  return entries.filter(productFromEntryAllowed);
}

/**
 * DG-259: the entry picks among `nodes` (at any depth) whose title or name holds `query`, each
 * entry once: a catalog choose-only picker searches its loaded list.
 */
export function matchingEntryPicks(
  nodes: readonly TreeNode[],
  query: string,
): CatalogPick[] {
  const needle = query.trim().toLocaleLowerCase();
  const out = new Map<string, CatalogPick>();
  const walk = (list: readonly TreeNode[]) => {
    for (const node of list) {
      if (node.children) walk(node.children);
      const pick = node.pick;
      if (
        pick?.source === "catalog" &&
        !out.has(pick.ref) &&
        (pick.title.toLocaleLowerCase().includes(needle) ||
          pick.name.toLocaleLowerCase().includes(needle))
      )
        out.set(pick.ref, pick);
    }
  };
  walk(nodes);
  return [...out.values()];
}

/** Most folders a locked picker reads the documents of (a project folder has few). */
export const SCOPE_FOLDER_LIMIT = 32;

/**
 * `rootId` and the folders below it among `folders`, root first, at most 12 levels deep and
 * `SCOPE_FOLDER_LIMIT` folders; a cycle in the parent links ends the walk.
 */
export function subtreeFolderIds(
  folders: readonly Pick<ManagedFolder, "id" | "parentId">[],
  rootId: string,
): string[] {
  const children = new Map<string, string[]>();
  for (const folder of folders) {
    if (folder.parentId === null) continue;
    const list = children.get(folder.parentId) ?? [];
    list.push(folder.id);
    children.set(folder.parentId, list);
  }
  const out = [rootId];
  const seen = new Set(out);
  let level = [rootId];
  for (let depth = 0; depth < 12 && level.length > 0; depth++) {
    const next: string[] = [];
    for (const id of level)
      for (const child of children.get(id) ?? []) {
        if (seen.has(child) || out.length >= SCOPE_FOLDER_LIMIT) continue;
        seen.add(child);
        out.push(child);
        next.push(child);
      }
    level = next;
  }
  return out;
}

/**
 * The tree of a locked picker: the root folder's own documents and its sub-folders at the top
 * (the root itself is the section), each sub-folder opening to its own; only `kinds`, and only
 * documents in the sub-tree.
 */
export function scopedTree(
  folders: readonly ManagedFolder[],
  documents: readonly ManagedDocument[],
  rootId: string,
  kinds: readonly string[],
): TreeNode[] {
  const inside = new Set(subtreeFolderIds(folders, rootId));
  const below = folders
    .filter((folder) => folder.id !== rootId && inside.has(folder.id))
    .map((folder) =>
      folder.parentId === rootId ? { ...folder, parentId: null } : folder,
    );
  const tree = mineTree(
    below,
    documents.filter((document) => inside.has(document.folderId)),
    kinds,
  );
  // DG-257: below a product folder other than the root (a sub-product) everything is shown
  // but not offered.
  const nested = new Set(
    below.filter((folder) => folder.product).map((f) => `folder:${f.id}`),
  );
  if (nested.size === 0) return tree;
  const shut = (node: TreeNode): TreeNode =>
    node.children
      ? { ...node, children: node.children.map(shut) }
      : { ...node, disabled: true };
  const walk = (node: TreeNode): TreeNode =>
    nested.has(node.id)
      ? shut(node)
      : node.children
        ? { ...node, children: node.children.map(walk) }
        : node;
  return tree.map(walk);
}

/** A locked picker's documents: the folder list, then each sub-tree folder's documents. */
async function readScoped(
  client: PickerClient,
  rootId: string,
  kinds: readonly string[],
  signal: AbortSignal,
): Promise<TreeNode[]> {
  const page = { limit: PICKER_PAGE_LIMIT, signal };
  const folders = await listAll((cursor) =>
    client.listFolders({ ...page, cursor }),
  ).catch(() => [] as ManagedFolder[]);
  const ids = subtreeFolderIds(folders, rootId);
  const lists = await Promise.all(
    ids.flatMap((folderId) =>
      (["mine", "shared-drafts"] as const).map((view) =>
        listAll((cursor) =>
          client.listDocuments({ ...page, view, folderId, cursor }),
        ).catch(() => [] as ManagedDocument[]),
      ),
    ),
  );
  return scopedTree(folders, lists.flat(), rootId, kinds);
}

/** The picks among `nodes` (at any depth) whose title holds `query`, each document once. */
export function matchingPicks(
  nodes: readonly TreeNode[],
  query: string,
): WsPick[] {
  const needle = query.trim().toLocaleLowerCase();
  const out = new Map<string, WsPick>();
  const walk = (list: readonly TreeNode[]) => {
    for (const node of list) {
      if (node.children) walk(node.children);
      const pick = node.pick;
      if (
        !node.disabled &&
        pick?.source === "ws" &&
        !out.has(pick.documentId) &&
        pick.title.toLocaleLowerCase().includes(needle)
      )
        out.set(pick.documentId, pick);
    }
  };
  walk(nodes);
  return [...out.values()];
}

/** A search hit as a choose-only picker sees it. */
export interface ChooseHit {
  id: string;
  title: string;
  kind: DocumentKind;
  folderId: string | null;
}

/** The hits a rule offers: its kinds, never `selfId`, inside `scopeIds` when it is given. */
export function choosableHits(
  hits: readonly ChooseHit[],
  rule: ChooseRule,
  selfId: string | null,
  scopeIds?: ReadonlySet<string>,
): WsPick[] {
  const seen = new Set<string>();
  const out: WsPick[] = [];
  for (const hit of hits) {
    if (
      seen.has(hit.id) ||
      hit.id === selfId ||
      !rule.kinds.includes(hit.kind) ||
      (scopeIds && (hit.folderId === null || !scopeIds.has(hit.folderId)))
    )
      continue;
    seen.add(hit.id);
    out.push({
      source: "ws",
      documentId: hit.id,
      title: hit.title,
      kind: hit.kind,
    });
  }
  return out;
}

/**
 * A choose-only picker's search over everything the person may read (one page of the
 * full-text search). A locked picker searches its loaded tree instead (`matchingPicks`).
 */
export async function chooseSearch(
  reads: ReferenceReads,
  rule: ChooseRule,
  query: string,
  signal: AbortSignal,
  selfId: string | null,
): Promise<WsPick[]> {
  const text = searchText(query);
  if (!text) return [];
  try {
    const found = await searchHosted(reads.client, text, signal, 1);
    return choosableHits(found.hits, rule, selfId);
  } catch {
    return [];
  }
}

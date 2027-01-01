/**
 * DG-257: what the product reading page (`product-page.tsx`) shows, worked out from the resolved
 * product (`GET /api/v1/products/{documentId}`) without React: the words, the people's groups in
 * their order, the ancestor trail, which defaults are missing and which sections have anything
 * to show (owner mockup 2026-10-31, RS-22 editorial concept).
 */
import type { ManagedFolder, SubjectDisplay } from "../guards";
import type { AttributeValue } from "../project/project-descriptor";
import {
  PRODUCT_DEFAULT_SLOTS,
  type ProductAsset,
  type ProductDefaultSlot,
  type ResolvedProduct,
} from "./product-guards";

export const PRODUCT_PAGE_LABELS = {
  updated: (when: string) => `Updated ${when}`,
  /** DG-665: the line on the byline owner's card. */
  ownerLine: "Owner",
  factsJump: "People and product facts",
  nothingYet:
    "Nothing here yet. Edit in the toolbar adds an illustration, documentation, people and facts.",
  illustration: "Illustration",
  documentation: "Product documentation",
  presentation: "Story",
  openPresentation: "Open story",
  gallery: "In pictures",
  pictures: (count: number) =>
    count === 1 ? "1 picture" : `${count} pictures`,
  viewAll: (count: number) => `View all (${count})`,
  expand: (title: string) => `Expand ${title}`,
  expandIllustration: "Expand illustration",
  facts: "Product facts",
  people: "People",
  subproducts: "Sub-products",
  showAll: (count: number) => `Show all (${count})`,
  showFewer: "Show fewer",
  catalogEntry: "Catalog entry",
  loading: "Opening the product…",
  failed: "This product could not be opened.",
  retry: "Retry",
  assetLoading: "Opening…",
  assetFailed: "This could not be shown.",
  assetRestricted: "You cannot open this.",
} as const;

/** The people categories the contract names; any other key is a custom category. */
const KNOWN_CATEGORIES: Readonly<Record<string, string>> = {
  "product-manager": "Product managers",
  specialist: "Specialists",
};

/** A stored key (`partner-manager`, `pricing-unit`) as words: "Partner manager", "Pricing unit". */
export function keyLabel(key: string): string {
  const words = key.split("-").filter(Boolean).join(" ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** A people category's heading: the contract's two by their plural, a custom one by its words. */
export function categoryLabel(key: string): string {
  return KNOWN_CATEGORIES[key] ?? keyLabel(key);
}

export interface PeopleGroup {
  key: string;
  label: string;
  people: SubjectDisplay[];
}

/**
 * The facts column's people: product managers first, then specialists, then every custom
 * category in the file's order; a category without people is left out.
 */
export function peopleGroups(
  people: readonly (readonly [string, readonly SubjectDisplay[]])[],
): PeopleGroup[] {
  const rank = (key: string) =>
    key === "product-manager" ? 0 : key === "specialist" ? 1 : 2;
  return people
    .map(([key, list], at) => ({ key, list, at }))
    .filter(({ list }) => list.length > 0)
    .sort((a, b) => rank(a.key) - rank(b.key) || a.at - b.at)
    .map(({ key, list }) => ({
      key,
      label: categoryLabel(key),
      people: [...list],
    }));
}

/** How many sub-products show before Show all. */
export const SUBPRODUCTS_SHOWN = 6;
/** How many gallery pictures the page draws before View all opens the rest in the lightbox. */
export const GALLERY_SHOWN = 3;

export interface TrailStep {
  folderId: string;
  name: string;
  /** The product file of an ancestor product folder (its page opens), else null (a folder). */
  productDocumentId: string | null;
}

/**
 * The breadcrumb above the header: the product folder's ancestors from the root down to its
 * parent, as far as the known folders reach. The product's own name is the H1, not a step.
 */
export function productTrail(
  folders: readonly ManagedFolder[],
  productFolderId: string,
): TrailStep[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const steps: TrailStep[] = [];
  const seen = new Set<string>([productFolderId]);
  let parentId = byId.get(productFolderId)?.parentId ?? null;
  while (parentId !== null && !seen.has(parentId)) {
    seen.add(parentId);
    const folder = byId.get(parentId);
    if (!folder) break;
    steps.unshift({
      folderId: folder.id,
      // An ancestor product reads by its product's name, as the sidebar shows it.
      name: folder.product?.name ?? folder.name,
      productDocumentId: folder.product?.documentId ?? null,
    });
    parentId = folder.parentId;
  }
  return steps;
}

/**
 * The defaults that are not set, in the contract's order. The page shows no hint for them
 * (owner 2026-10-31: hidden for everyone until the editing part brings real pickers).
 */
export function missingDefaults(
  defaults: Readonly<Record<ProductDefaultSlot, ProductAsset | null>>,
): ProductDefaultSlot[] {
  return PRODUCT_DEFAULT_SLOTS.filter((slot) => defaults[slot] === null);
}

/** Whether the main column draws anything for a reader (a sparse product draws nothing). */
export function hasMainContent(product: ResolvedProduct): boolean {
  const { illustration, documentation, presentation } = product.defaults;
  return (
    illustration !== null ||
    documentation !== null ||
    presentation !== null ||
    product.gallery.length > 0
  );
}

/** Whether the facts column draws anything (people, attributes, the catalog, sub-products). */
export function hasFacts(product: ResolvedProduct): boolean {
  return (
    peopleGroups(product.people).length > 0 ||
    product.attributes.length > 0 ||
    product.catalog !== null ||
    product.children.length > 0
  );
}

/** A plain `https://` value is drawn as a link; anything else as text. */
export function attributeLink(value: AttributeValue): string | null {
  if (typeof value !== "string" || !/^https:\/\/\S+$/.test(value)) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/**
 * The words a link attribute shows: its site's name (`help.example.com`), never the whole address
 * wrapping mid-word (owner 2026-10-31). The address stays the link's target.
 */
export function linkSiteName(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, "") || link;
  } catch {
    return link;
  }
}

/**
 * The day the product file last changed, in the mockup's form: "31 October 2026" (owner
 * 2026-10-31; the document cover writes dates the same way). `timeZone` is for tests; the page
 * uses the reader's own.
 */
export function updatedOn(
  iso: string | undefined,
  timeZone?: string,
): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "long",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

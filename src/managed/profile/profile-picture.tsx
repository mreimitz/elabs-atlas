/**
 * DG-260: an Image asset's picture by its document id, as a profile's logo, a gallery tile and a
 * project card show it. The document says which version the reader sees (its current publication
 * when it has one, else its head revision, the version an author of a draft reads); that
 * version's one linked image is the picture (`image-asset-page.ts`). Answers are remembered per
 * document for the session, so a list of folders asks once per logo.
 *
 * `ProfileGlyph` is the logo of a profile folder: the picture when it loads, else (DG-259) the
 * icon of the catalog entry a product names, else the kind's glyph (`FolderKanban` for a
 * project, DG-256 `Package` for a product).
 *
 * DG-338 (pages in one hop): a product or project page whose resolve named the logo's version
 * (`iconVersion`) reads that version alone, in one request, through the memory its sections
 * share (`version-picture.ts`); without one the logo is read as above.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { kindListIcon } from "../asset-kinds";
import { cn } from "@elabs-ai/components-ui";
import { catalogService } from "../../catalog/catalog-service";
import { ArchMark } from "../../nodes/arch-mark";
import type { FolderProfile } from "../guards";
import {
  productEntryName,
  productIcon,
  type ProductIcon,
} from "./product-icon";
import type { PictureSource } from "../image-asset-page";
import { managedClient } from "../store";
import { cardLimiter } from "../use-managed-compiled";
import { assetPicture, pictureKey, type AssetVersion } from "./version-picture";

const LIMIT = 256;
const answers = new Map<string, Promise<string | null>>();

/** The version of an Image asset a reader sees: its publication when it has one, else its head. */
export function pictureSourceOf(document: {
  id: string;
  headRevisionId: string;
  publicationId: string | null;
}): PictureSource {
  return document.publicationId !== null
    ? { kind: "publication", publicationId: document.publicationId }
    : {
        kind: "revision",
        documentId: document.id,
        revisionId: document.headRevisionId,
      };
}

/** A refusal that means "not yours to author" (404, or 403), not a failed read. */
function notAuthorable(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 404 || status === 403;
}

/**
 * The version of `documentId` the caller sees, read without a publication named: the authoring
 * view (`getDocument`) for an author, else (GitHub #23) its current publication, which a
 * reader of the publication alone may read where the authoring view is 404. A board card, a
 * tree row or a search hit names only the icon's document, so without this every reader but
 * the icon's author saw the kind's glyph where the page showed the logo.
 */
async function sourceOf(documentId: string): Promise<PictureSource | null> {
  const client = managedClient();
  try {
    const { value: document } = await client.getDocument(documentId);
    return document.kind === "image" ? pictureSourceOf(document) : null;
  } catch (error) {
    if (!notAuthorable(error)) throw error;
  }
  const published = await client.getPublishedDocument(documentId);
  return published.document.kind === "image"
    ? { kind: "publication", publicationId: published.publication.id }
    : null;
}

/** The version a picture source names, for the per-version memory; null for any other source. */
function versionOf(source: PictureSource): AssetVersion | null {
  return source.kind === "revision"
    ? { documentId: source.documentId, revisionId: source.revisionId }
    : source.kind === "publication"
      ? { publicationId: source.publicationId }
      : null;
}

/**
 * The version of `documentId` to draw: DG-258, a publication the server already named as
 * readable is read as it is (a reader may read it but not the document's authoring view); else
 * the document says which (`sourceOf`), one request in a card slot of its own.
 */
async function load(
  documentId: string,
  publicationId: string | null,
): Promise<string | null> {
  const source: PictureSource | null =
    publicationId !== null
      ? { kind: "publication", publicationId }
      : await cardLimiter.run(
          () => sourceOf(documentId),
          new AbortController().signal,
        );
  const version = source === null ? null : versionOf(source);
  // DG-338: the picture itself through the per-version memory a page's sections and logo share,
  // so a sidebar row and the page's header showing one icon read it once.
  return version === null ? null : assetPicture(version);
}

/** Forget the remembered picture of `documentId` (after its upload or a new version). */
export function forgetDocumentPicture(documentId: string): void {
  answers.delete(documentId);
}

function remembered(
  documentId: string,
  publicationId: string | null = null,
): Promise<string | null> {
  const key =
    publicationId === null ? documentId : `${documentId}@${publicationId}`;
  const hit = answers.get(key);
  if (hit) return hit;
  if (answers.size >= LIMIT) {
    const oldest = answers.keys().next().value;
    if (oldest !== undefined) answers.delete(oldest);
  }
  // `load` takes its card slots itself, one per request, never one inside another.
  const loading = load(documentId, publicationId).catch(() => {
    // Unreadable or gone: the glyph shows; a later mount asks again.
    answers.delete(key);
    return null;
  });
  answers.set(key, loading);
  return loading;
}

/**
 * DG-261: the remembered read of `documentId`'s picture address, for a surface that waits for
 * every read (a print view's `track`); the hook below answers from the same read.
 */
export function documentPicture(
  documentId: string,
  publicationId: string | null = null,
): Promise<string | null> {
  return remembered(documentId, publicationId);
}

/** The address of an Image asset's picture, `null` while loading, when unset or unreadable. */
export function useDocumentPicture(
  documentId: string | null,
  publicationId: string | null = null,
): string | null {
  return usePicture(documentId, publicationId, null);
}

/**
 * `useDocumentPicture`, or (DG-338) with `version` the picture at the version a page's resolve
 * named: one request, shared with the page's sections, a failed read shown as no picture.
 */
function usePicture(
  documentId: string | null,
  publicationId: string | null,
  version: AssetVersion | null,
): string | null {
  const key =
    documentId === null
      ? null
      : version !== null
        ? pictureKey(version)
        : `d:${documentId}:${publicationId ?? ""}`;
  // Keyed by the document, as before: a new version shows the last picture until it loads.
  const [answer, setAnswer] = useState<{
    id: string;
    src: string | null;
  } | null>(null);
  useEffect(() => {
    if (key === null || documentId === null) return;
    let live = true;
    const reading =
      version !== null
        ? assetPicture(version).catch(() => null)
        : remembered(documentId, publicationId);
    void reading.then((src) => {
      if (live) setAnswer({ id: documentId, src });
    });
    return () => {
      live = false;
    };
    // `key` names `documentId`, `publicationId` and `version`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return documentId !== null && answer?.id === documentId ? answer.src : null;
}

const NO_CATALOG = () => () => {};

/**
 * DG-259: `productIcon` with the catalog read live; a product that names no entry never loads
 * the catalog.
 */
export function useProductIcon(product: {
  iconDocumentId: string | null;
  iconPublicationId?: string | null;
  catalog?: string | null;
  iconCatalog?: string | null;
}): ProductIcon {
  const name =
    productEntryName(product.iconCatalog) ?? productEntryName(product.catalog);
  const read = () =>
    name === null ? undefined : catalogService.get(name)?.icon;
  const entryIcon = useSyncExternalStore(
    name === null ? NO_CATALOG : catalogService.subscribe,
    read,
    read,
  );
  return productIcon(product, () => entryIcon);
}

/**
 * DG-311 (owner decision 2026-11-02, "square mark only"): a 16 px row shows a square mark alone.
 * A wordmark, wider than one and a half times its height, is a smudge at that size, so a row
 * (`mark="square"`) passes over it to the next branch: the entry's icon, else the kind's glyph.
 * The page header (`mark="any"`) shows the whole logo at 3 rem. A picture's shape is read once it
 * has loaded and remembered for the session; until then the row shows it, as every mark was
 * shown before.
 */
type MarkShape = "square" | "wide";
const shapes = new Map<string, MarkShape>();

function shapeOf(width: number, height: number): MarkShape {
  return width > 0 && height > 0 && width > height * 1.5 ? "wide" : "square";
}

/** The shape of a catalog entry's drawn mark: its `img` once loaded, or its inline `svg`'s viewBox. */
function measureMark(
  element: HTMLElement | null,
  report: (shape: MarkShape) => void,
): () => void {
  if (!element) return () => {};
  const img = element.querySelector("img");
  if (img) {
    const read = () => report(shapeOf(img.naturalWidth, img.naturalHeight));
    if (img.complete && img.naturalWidth > 0) {
      read();
      return () => {};
    }
    img.addEventListener("load", read);
    return () => img.removeEventListener("load", read);
  }
  const svg = element.querySelector("svg");
  const box = svg
    ?.getAttribute("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  // A wordmark without a viewBox cannot be told from a square one: it shows as it is.
  report(
    box && box.length === 4 && box.every(Number.isFinite)
      ? shapeOf(box[2]!, box[3]!)
      : "square",
  );
  return () => {};
}

const ROW_PICTURE = "size-4 shrink-0 rounded-sm object-contain";
const ROW_ENTRY =
  "size-4 overflow-hidden [&_img]:size-full [&_img]:object-contain [&_svg]:size-full [&>*]:size-full!";
const ROW_GLYPH = "size-4 shrink-0";
// The header's mark: 3 rem tall, as wide as the logo's shape asks (a wordmark keeps its width).
const HEADER_PICTURE =
  "h-12 w-auto max-w-48 shrink-0 rounded-md object-contain";
const HEADER_ENTRY =
  "h-12 w-auto max-w-48 shrink-0 [&_img]:h-full [&_img]:w-auto [&_img]:max-w-48 [&_svg]:h-full [&_svg]:w-auto [&>*]:h-full! [&>*]:w-auto!";
const HEADER_GLYPH = "size-8 shrink-0 text-muted-foreground";

/**
 * A profile folder's logo: its Image asset, else (DG-259, `useProductIcon`) the icon of the
 * catalog entry a product names, else the kind's glyph (a project's when the kind is not given;
 * DG-256 a product's `Package`). Decoration: the name labels it.
 *
 * DG-311: every branch is a 16 px row icon unless `className` sizes it (the tree and search
 * rows pass none), keeps its aspect ratio and never overflows its box: an uploaded picture has
 * no size of its own, and `ServiceLogo` fixes its own width inline, which only an important
 * class overrides. Either one used to spill over the row and hide the name beside it. A row
 * shows a square mark only (`mark`, above); the header (`mark="any"`) shows any logo.
 */
export function ProfileGlyph({
  profile,
  mark = "square",
  className,
}: {
  profile: Pick<FolderProfile, "iconDocumentId"> & {
    kind?: FolderProfile["kind"];
    /** DG-258: the icon's publication when the server named it readable. */
    iconPublicationId?: string | null;
    /** DG-259: the catalog entry a product names (`Folder.product.catalog`). */
    catalog?: string | null;
    /** DG-311: the catalog entry the product's icon names (`defaults.icon`); before `catalog`. */
    iconCatalog?: string | null;
    /**
     * DG-338: the icon's version as the page's resolve named it (its publication, or a draft's
     * head revision); the picture is then read in one request. Null or absent: read as before.
     */
    iconVersion?: AssetVersion | null;
  };
  /** `square`: a row's 16 px mark, a wordmark passed over; `any`: the header's whole logo. */
  mark?: "square" | "any";
  className?: string;
}) {
  const icon = useProductIcon(profile);
  const src = usePicture(
    icon.kind === "own" ? icon.documentId : null,
    icon.kind === "own" ? icon.publicationId : null,
    icon.kind === "own" ? (profile.iconVersion ?? null) : null,
  );
  const [broken, setBroken] = useState<string | null>(null);
  const [, rerender] = useState(0);
  const note = useCallback((key: string, shape: MarkShape) => {
    if (shapes.get(key) === shape) return;
    shapes.set(key, shape);
    rerender((n) => n + 1);
  }, []);
  const probe = mark === "square";
  const entryRef = useRef<HTMLSpanElement>(null);
  const ownShown =
    src !== null && src !== broken && !(probe && shapes.get(src) === "wide");
  const entryKey =
    icon.kind !== "none" && icon.entryIcon !== null ? icon.entryIcon : null;
  const entryShown =
    !ownShown &&
    entryKey !== null &&
    !(probe && shapes.get(`entry:${entryKey}`) === "wide");
  useEffect(() => {
    if (!probe || !entryShown || entryKey === null) return;
    if (shapes.has(`entry:${entryKey}`)) return;
    return measureMark(entryRef.current, (shape) =>
      note(`entry:${entryKey}`, shape),
    );
  }, [probe, entryShown, entryKey, note]);
  if (ownShown)
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        draggable={false}
        onError={() => setBroken(src)}
        onLoad={
          probe
            ? (event) =>
                note(
                  src,
                  shapeOf(
                    event.currentTarget.naturalWidth,
                    event.currentTarget.naturalHeight,
                  ),
                )
            : undefined
        }
        data-slot="profile-logo"
        className={cn(probe ? ROW_PICTURE : HEADER_PICTURE, className)}
      />
    );
  // The entry's icon also stands in while the product's own picture loads or cannot be read.
  if (entryShown)
    return (
      <ArchMark
        ref={entryRef}
        aria-hidden="true"
        icon={entryKey}
        size={64}
        data-slot="profile-entry-icon"
        className={cn(probe ? ROW_ENTRY : HEADER_ENTRY, className)}
      />
    );
  const Glyph = kindListIcon(profile.kind ?? "project");
  return (
    <Glyph
      aria-hidden="true"
      data-slot="profile-glyph"
      className={cn(probe ? ROW_GLYPH : HEADER_GLYPH, className)}
    />
  );
}

/**
 * DG-257: the product reading page. DG-311 (owner review 2026-11-02, "a document with a margin"):
 * the page is read like a document. Its column is the document Web view's (`ProfilePageFrame
 * width="document"`: the same gutter and measure, `web-grid.css`); its header a document's hero,
 * stacked: the mark, the name, the lead and the byline (the top bar's trail names the kind, so no
 * badge repeats it). Under it the text column carries the illustration, the documentation, the
 * presentation and the pictures, each under an eyebrow; beside it, from 58 rem of the page's
 * width, a margin column with a hairline at its left: people, the product facts with the catalog
 * entry, the sub-products and Used in. Below 58 rem the margin follows the text under a rule,
 * reached by the header's jump link. Nothing shows twice. A bare product shows a reader its
 * header alone and a person who may edit it one quiet sentence. Every link goes through the
 * shared link layer (`SurfaceLink`), with its type icon and hover card.
 *
 * The folder trail, Edit and the Form/Source switch are the top bar's, as on a document page;
 * copying the product's reference is the top bar's ⋮ menu. The page draws with the shared profile
 * shell and tokens (`profile-page.tsx`, as a project's page) and keeps no chrome of its own.
 *
 * Everything comes from `GET /api/v1/products/{documentId}` (DG-256) and is drawn with the
 * components that already draw it: the diagram renderer and the Image asset picture for the
 * illustration and the gallery, the DG-251 lightbox for expansion (the gallery as one DG-252
 * sequence), the inline Markdown document for the documentation, `PersonButton` for every
 * person. Used in (DG-258) is the server's usage read (`listProductUses`, `product-uses.ts`): its
 * counts, three representative links and View all with the whole list; no uses, no block. The
 * inline slide waits for DG-223.
 *
 * The page is also its Form (DG-257, `product-edit.tsx`): while Edit is on and Form is chosen,
 * the name and the lead are typed in place, the mark's menu changes the icon, and each part grows
 * its controls where it stands; a part not set waits as one quiet row. It writes the product
 * file's text through the text store, as Source does. What it then shows is the edited text
 * (`readProductDraft`) named by the resolved product: a default or picture removed in the text
 * disappears at once, a new one shows once the server has read the saved revision.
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
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Dialog,
  DialogTrigger,
  Label,
  Skeleton,
  StatePanel,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { ArrowDown, ChevronRight, Expand } from "lucide-react";
import { SurfaceLink } from "../../interaction/surface-link";
import { prefersReducedMotion } from "../../motion";
import { toHash } from "../../routes/use-hash";
import { DialogShell } from "../../shell/dialog-shell";
import {
  markdownTextActions,
  markdownTextStore,
} from "../editing/use-managed-editing";
import { useMarkdownText } from "../markdown-document-workspace";
import { usePickDocument } from "../profile/use-pick-document";
import { usePageRead } from "../page-cache";
import { useDocumentChanges } from "../document-changes";
import { CLEAN_LOOK } from "../document-embeds";
import { useShownManagedDocument } from "../document-store";
import { PersonButton } from "../person-card";
import type { Tagged } from "../client";
import { managedClient } from "../store";
import { createPager, usePager } from "../pager";
import { LOADER_TIMEOUT_MS } from "../timed-loader";
import { IMAGE_PAGE_LABELS } from "../image-asset-page";
import { usedInHref } from "../used-in";
import { UsedInBody } from "../used-in-panel";
import {
  catalogEntryName,
  useCatalogServiceEntry,
} from "../figures/catalog-card";
import {
  FigureGalleryScope,
  FigureOrderScope,
  figureRootProps,
  usePictureFigure,
  useWebFigures,
  type FigureSlide,
  type WebFigure,
} from "../figures/figure-lightbox";
import { FigureLightboxProvider } from "../figures/figure-lightbox-dialog";
import type { FigureRequest } from "../figures/figure-renderer";
import { useFigure } from "../figures/render-figure";
import type { ProfilePageProps } from "../profile/profile-area";
import {
  PROFILE_FACT_LABEL,
  PROFILE_FACT_VALUE,
  PROFILE_FACTS_GRID,
  PROFILE_COLUMNS,
  PROFILE_MARGIN_BESIDE,
  PROFILE_MARGIN_PANEL,
  ProfileHeader,
  ProfilePageFrame,
  ProfileSection,
} from "../profile/profile-page";
import { ProfileGlyph } from "../profile/profile-picture";
import { listedProductIcon } from "../profile/product-icon";
import {
  assetVersion,
  useAssetPicture,
  type AssetPictureState,
} from "../project/asset-read";
import { InlineDocument } from "../project/inline-document";
import { attributeText } from "../project/project-view";
import type {
  ProductAsset,
  ProductDefaultSlot,
  ProductNode,
  ProductPicture,
  ProductResolved,
  ResolvedProduct,
} from "./product-guards";
import {
  FactsEditor,
  GalleryEditor,
  IconMenu,
  NameField,
  PeopleEditor,
  SlotSection,
  SubproductsEditor,
  SummaryField,
  type ProductEditing,
} from "./product-edit";
import {
  productPickRequest,
  readProductDraft,
  type ProductDraft,
} from "./product-draft";
import {
  GALLERY_SHOWN,
  PRODUCT_PAGE_LABELS as L,
  SUBPRODUCTS_SHOWN,
  attributeLink,
  hasFacts,
  hasMainContent,
  keyLabel,
  linkSiteName,
  peopleGroups,
  updatedOn,
} from "./product-page-model";
import {
  PRODUCT_USES_FIRST_PAGE,
  PRODUCT_USES_LABELS as U,
  PRODUCT_USES_PAGE,
  hasProductUses,
  productUseItem,
  productUseLinks,
  productUseRow,
  productUsesCountText,
  productUsesSummary,
  productUsesTotal,
  type ProductUseItem,
  type ProductUsesPage,
} from "./product-uses";

/** A link row of the page, as a project's page draws its links. */
const LINK_ROW = "inline-flex max-w-full items-center rounded-sm text-body";

/** A text button that reads as a link (Retry, Show all, View all). */
const TEXT_ACTION = "h-auto p-0";

/** A fact's link: the site's name, never the whole address (owner 2026-10-31). */
const FACT_LINK =
  "inline-flex max-w-full items-center rounded-sm font-semibold [overflow-wrap:anywhere]";
/**
 * A row of the margin that leads to another page (a sub-product, a diagram the product is used
 * in): the page's own text, bold, no underline until the pointer rests on it; a link's blue is
 * kept for a fact that leaves Atlas (owner mock 2026-11-02).
 */
const QUIET_ROW = "text-foreground no-underline hover:underline";
/** A sub-product's row: its mark, its name and a chevron at the end. */
const SUB_ROW = `flex min-h-8 w-full items-center gap-2 rounded-sm py-1 text-body font-semibold max-sm:min-h-11 ${QUIET_ROW}`;

/** The text column's parts, in reading order. */
const MAIN_SLOTS = ["illustration", "documentation", "presentation"] as const;
type MainSlot = (typeof MAIN_SLOTS)[number];

const RESOLVE_DELAY_MS = 400;

type Resolved =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; value: ProductResolved };

/**
 * The server's resolved product. The first read starts at once; a new revision of the file
 * (autosave while its YAML is edited beside the page) asks again after a pause and keeps the
 * page it has meanwhile. DG-338: the answer is remembered (`page-cache.ts`), so a page shown
 * again paints at once and asks again in the background, with the answer's read tag (the `ETag`
 * header, per reader, since contract 1.3.0; the body's `etag` stays the edits' `If-Match`).
 */
function useProductResolved(
  documentId: string | null,
  key: string,
): { resolved: Resolved; retry: () => void } {
  const { state, retry } = usePageRead<Tagged<ProductResolved>>(
    documentId === null ? null : ["product", documentId],
    {
      read: (signal) =>
        managedClient().getProductTagged(documentId ?? "", signal),
      readIfChanged: (etag, signal) =>
        managedClient().getProductIfChanged(documentId ?? "", etag, signal),
      etagOf: (answer) => answer.etag,
    },
    { version: key, delayMs: RESOLVE_DELAY_MS },
  );
  return {
    resolved:
      state.kind === "ready"
        ? { kind: "ready", value: state.value.value }
        : state,
    retry,
  };
}

type PictureState = AssetPictureState;

function docHref(documentId: string): string {
  return usedInHref(documentId);
}

/** A local failure with Retry in place. */
function LocalFailure({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <Text tone="muted">{message}</Text>
      <Button
        type="button"
        variant="link"
        className="inline-link"
        onClick={onRetry}
      >
        {L.retry}
      </Button>
    </div>
  );
}

/** A figure root with its caption and the Expand button below (the mockup's figcaption). */
function HeroFigure({
  figure,
  caption,
  state,
  children,
}: {
  figure: WebFigure | null;
  caption: string | null;
  state: string;
  children: ReactNode;
}) {
  return (
    <figure
      data-slot="product-illustration"
      data-state={state}
      className="m-0 flex min-w-0 flex-col gap-2"
    >
      <div
        {...figureRootProps(figure)}
        className="min-w-0 overflow-hidden rounded-lg border border-border"
      >
        {children}
      </div>
      {caption || figure ? (
        <figcaption className="flex min-w-0 items-center justify-between gap-2">
          <Text variant="caption" tone="muted" className="min-w-0 break-words">
            {caption}
          </Text>
          {figure ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="max-sm:size-11"
              aria-label={L.expandIllustration}
              onClick={figure.open}
            >
              <Expand aria-hidden="true" />
            </Button>
          ) : null}
        </figcaption>
      ) : null}
    </figure>
  );
}

function DiagramIllustration({
  asset,
  revisionId,
}: {
  asset: ProductAsset;
  revisionId: string | null;
}) {
  const target = useRef<HTMLDivElement>(null);
  const title = asset.title ?? "";
  const request = useMemo<FigureRequest | null>(
    () =>
      asset.publicationId !== null || revisionId !== null
        ? {
            part: {
              documentId: asset.documentId,
              // A publication is drawn from its snapshot; the revision is not read.
              revisionId: revisionId ?? "",
              publicationId: asset.publicationId,
            },
            lens: "technical",
            look: CLEAN_LOOK,
          }
        : null,
    [asset.documentId, asset.publicationId, revisionId],
  );
  const state = useFigure(request, target);
  const slides = useMemo<FigureSlide[] | null>(
    () =>
      request
        ? [
            {
              title,
              href: docHref(asset.documentId),
              picture: { kind: "figure", request, alt: title },
            },
          ]
        : null,
    [request, title, asset.documentId],
  );
  const figure =
    useWebFigures(state.status === "ready" ? 0 : undefined, slides)?.[0] ??
    null;
  const [round, setRound] = useState(0);
  return (
    <div ref={target} key={round}>
      <HeroFigure
        figure={figure}
        caption={state.status === "ready" ? title : null}
        state={state.status}
      >
        {state.status === "ready" ? (
          <img
            src={state.figure.url}
            alt={title}
            width={state.figure.width}
            height={state.figure.height}
            decoding="async"
            className="block h-auto w-full"
          />
        ) : state.status === "failed" || state.status === "unsupported" ? (
          <LocalFailure
            message={L.assetFailed}
            onRetry={() => setRound((n) => n + 1)}
          />
        ) : (
          <Skeleton
            aria-label={L.assetLoading}
            className="aspect-[16/7] w-full"
          />
        )}
      </HeroFigure>
    </div>
  );
}

/**
 * A draft diagram is drawn from its head revision (a publication needs none). DG-338 (pages in
 * one hop): the product's resolve names it (`headRevisionId`); only a resolve without it (a
 * server before contract 1.3.0) asks the document, remembered with the page.
 */
function useHeadRevision(asset: ProductAsset): string | null {
  const needed = asset.publicationId === null && asset.headRevisionId === null;
  const { state } = usePageRead<string>(
    needed ? ["head-revision", asset.documentId] : null,
    {
      read: (signal) =>
        managedClient()
          .getDocument(asset.documentId, signal)
          .then(({ value }) => value.headRevisionId),
    },
  );
  if (asset.publicationId === null && asset.headRevisionId !== null)
    return asset.headRevisionId;
  return state.kind === "ready" ? state.value : null;
}

function DiagramDefault({ asset }: { asset: ProductAsset }) {
  const revisionId = useHeadRevision(asset);
  return <DiagramIllustration asset={asset} revisionId={revisionId} />;
}

function PictureIllustration({ asset }: { asset: ProductAsset }) {
  const { picture, retry } = useAssetPicture(asset);
  const title = asset.title ?? "";
  const figure = usePictureFigure(picture.status === "ready" ? 0 : undefined, {
    src: picture.status === "ready" ? picture.src : "",
    alt: title,
    title,
    href: usedInHref(asset.documentId),
  });
  return (
    <HeroFigure
      figure={figure}
      caption={picture.status === "ready" ? title : null}
      state={picture.status}
    >
      {picture.status === "ready" ? (
        <img
          src={picture.src}
          alt={title}
          decoding="async"
          draggable={false}
          className="block h-auto w-full"
        />
      ) : picture.status === "failed" ? (
        <LocalFailure message={L.assetFailed} onRetry={retry} />
      ) : (
        <Skeleton
          aria-label={L.assetLoading}
          className="aspect-[16/7] w-full"
        />
      )}
    </HeroFigure>
  );
}

function Illustration({ asset }: { asset: ProductAsset }) {
  if (asset.status === "restricted")
    return (
      <figure
        data-slot="product-illustration"
        data-state="restricted"
        className="m-0"
      >
        <Text tone="muted">{L.assetRestricted}</Text>
      </figure>
    );
  if (asset.kind === "image") return <PictureIllustration asset={asset} />;
  return <DiagramDefault asset={asset} />;
}

/** The documentation as page content, under its eyebrow. */
function Documentation({ asset }: { asset: ProductAsset }) {
  return (
    <ProfileSection
      slot="product-documentation"
      variant="eyebrow"
      title={L.documentation}
    >
      <InlineDocument asset={asset} retry />
    </ProfileSection>
  );
}

/** The presentation's link (the deck opens in its own tab). */
function PresentationLink({ asset }: { asset: ProductAsset }) {
  if (asset.status === "restricted")
    return <Text tone="muted">{L.assetRestricted}</Text>;
  return (
    <SurfaceLink
      href={usedInHref(asset.documentId)}
      data-slot="product-presentation-link"
      className={LINK_ROW}
    >
      <span className="truncate">{asset.title ?? L.openPresentation}</span>
    </SurfaceLink>
  );
}

function pictureTitle(picture: ProductPicture): string {
  return picture.caption ?? picture.title ?? "";
}

/** One gallery picture registered in the lightbox's sequence (drawn or not). */
function useGalleryFigure(
  picture: ProductPicture,
  at: number,
): { state: PictureState; figure: WebFigure | null; retry: () => void } {
  const readable = picture.status !== "restricted";
  const { picture: state, retry } = useAssetPicture(readable ? picture : null);
  const title = pictureTitle(picture);
  const figure = usePictureFigure(state.status === "ready" ? at : undefined, {
    src: state.status === "ready" ? state.src : "",
    alt: picture.alt ?? title,
    title,
    // The heading already shows the caption when there is one; a second line repeated it.
    caption:
      picture.caption && picture.caption !== title
        ? picture.caption
        : undefined,
    // DG-314 (owner 2026-11-04): the credit shows in the full-size view, not on the tile.
    provenance: picture.credit
      ? IMAGE_PAGE_LABELS.credit(picture.credit)
      : undefined,
    href: readable ? usedInHref(picture.documentId) : null,
  });
  return { state, figure, retry };
}

function GalleryTile({
  picture,
  at,
  report,
}: {
  picture: ProductPicture;
  at: number;
  /** Hands the gallery this tile's figure (View all opens the sequence on the first one). */
  report: (figure: WebFigure | null) => void;
}) {
  const { state, figure, retry } = useGalleryFigure(picture, at);
  const title = pictureTitle(picture);
  useEffect(() => report(figure), [report, figure]);
  return (
    <li
      data-slot="product-gallery-picture"
      data-state={state.status}
      className="flex min-w-0 flex-col gap-1.5"
    >
      {picture.status === "restricted" ? (
        <Text tone="muted">{L.assetRestricted}</Text>
      ) : state.status === "ready" ? (
        <Button
          type="button"
          variant="ghost"
          className="block h-auto w-full overflow-hidden rounded-lg border border-border p-0"
          aria-label={L.expand(title || L.gallery)}
          disabled={!figure}
          onClick={() => figure?.open()}
        >
          <img
            src={state.src}
            alt=""
            decoding="async"
            draggable={false}
            className="block aspect-video w-full object-cover"
          />
        </Button>
      ) : state.status === "failed" ? (
        <LocalFailure message={L.assetFailed} onRetry={retry} />
      ) : (
        <Skeleton aria-label={L.assetLoading} className="aspect-video w-full" />
      )}
      {title && picture.status !== "restricted" ? (
        <Text variant="caption" tone="muted" className="break-words">
          {title}
        </Text>
      ) : null}
    </li>
  );
}

/** A picture past the first three: in the sequence once View all asked for it, never drawn. */
function GalleryRest({ picture, at }: { picture: ProductPicture; at: number }) {
  useGalleryFigure(picture, at);
  return null;
}

/** The product gallery (exported for the lightbox tests). */
export function Gallery({ gallery }: { gallery: readonly ProductPicture[] }) {
  const [all, setAll] = useState(false);
  const first = gallery.slice(0, GALLERY_SHOWN);
  const rest = gallery.slice(GALLERY_SHOWN);
  // The drawn tiles' figures; the lightbox's sequence takes the rest in as they are read.
  const figures = useRef<(WebFigure | null)[]>([]);
  const shownCount = first.length;
  const reports = useMemo(
    () =>
      Array.from(
        { length: shownCount },
        (_, index) => (figure: WebFigure | null) => {
          figures.current[index] = figure;
        },
      ),
    [shownCount],
  );
  return (
    <ProfileSection
      slot="product-gallery"
      variant="eyebrow"
      title={L.gallery}
      action={
        <Text variant="caption" tone="muted" className="shrink-0">
          {L.pictures(gallery.length)}
        </Text>
      }
    >
      <FigureGalleryScope at={0}>
        <ul className="m-0 grid min-w-0 list-none grid-cols-1 gap-4 p-0 sm:grid-cols-3">
          {first.map((picture, index) => (
            <GalleryTile
              key={picture.documentId}
              picture={picture}
              at={index}
              report={reports[index]!}
            />
          ))}
        </ul>
        {all
          ? rest.map((picture, index) => (
              <GalleryRest
                key={picture.documentId}
                picture={picture}
                at={GALLERY_SHOWN + index}
              />
            ))
          : null}
      </FigureGalleryScope>
      {rest.length > 0 ? (
        <Button
          type="button"
          variant="link"
          className={`${TEXT_ACTION} self-start`}
          onClick={() => {
            setAll(true);
            figures.current.find((figure) => figure != null)?.open();
          }}
        >
          {L.viewAll(gallery.length)}
        </Button>
      ) : null}
    </ProfileSection>
  );
}

/** People by category, in the margin: a caption per category, each person with their avatar. */
export function People({ product }: { product: ResolvedProduct }) {
  const groups = peopleGroups(product.people);
  if (groups.length === 0) return null;
  return (
    <ProfileSection slot="product-people" title={L.people}>
      <dl className="m-0 flex min-w-0 flex-col gap-3">
        {groups.map((group) => (
          <div key={group.key} className="flex min-w-0 flex-col gap-1">
            <dt className="text-caption text-muted-foreground">
              {group.label}
            </dt>
            <dd className="m-0 min-w-0">
              <ul
                data-people-category={group.key}
                className="m-0 flex min-w-0 list-none flex-col p-0"
              >
                {group.people.map((person) => (
                  <li
                    key={person.id}
                    className="flex min-h-10 min-w-0 items-center gap-2.5 py-1"
                  >
                    <PersonButton
                      person={{
                        subjectId: person.id,
                        name: person.displayName,
                      }}
                      size="md"
                      place="other"
                      line={group.label}
                    />
                    <Text className="min-w-0 font-semibold break-words">
                      {person.displayName}
                    </Text>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
    </ProfileSection>
  );
}

/** The catalog entry the product names, as the facts' last row: "Catalog entry: Data Cloud". */
function CatalogRow({
  catalog,
  fallback,
}: {
  catalog: NonNullable<ResolvedProduct["catalog"]>;
  /** The product's name, while the catalog has not named the entry. */
  fallback: string;
}) {
  const name = catalogEntryName(catalog.reference);
  const entry = useCatalogServiceEntry(name);
  if (!name) return null;
  const [vendor = "", ...rest] = name.split("/");
  return (
    <>
      <dt className={PROFILE_FACT_LABEL}>{L.catalogEntry}</dt>
      <dd className={PROFILE_FACT_VALUE}>
        <SurfaceLink
          href={toHash({ kind: "catalog", vendor, entry: rest.join("/") })}
          data-slot="product-catalog-link"
          className={FACT_LINK}
        >
          {entry?.label ?? fallback}
        </SurfaceLink>
      </dd>
    </>
  );
}

/** One fact's value: a link through the shared link layer, else its text. */
export function FactValue({
  value,
}: {
  value: ResolvedProduct["attributes"][number][1];
}) {
  const link = attributeLink(value);
  if (!link) return <Text className="break-words">{attributeText(value)}</Text>;
  return (
    <SurfaceLink href={link} className={FACT_LINK}>
      {linkSiteName(link)}
    </SurfaceLink>
  );
}

/**
 * The product facts (exported for the DG-283 link-surface tests): a label and its value per row,
 * the catalog entry last.
 */
export function ProductFacts({ product }: { product: ResolvedProduct }) {
  if (product.attributes.length === 0 && product.catalog === null) return null;
  return (
    <ProfileSection title={L.facts}>
      <dl data-slot="product-attributes" className={PROFILE_FACTS_GRID}>
        {product.attributes.map(([key, value]) => (
          <Fragment key={key}>
            <dt className={PROFILE_FACT_LABEL}>{keyLabel(key)}</dt>
            <dd className={PROFILE_FACT_VALUE}>
              <FactValue value={value} />
            </dd>
          </Fragment>
        ))}
        {product.catalog ? (
          <CatalogRow catalog={product.catalog} fallback={product.name} />
        ) : null}
      </dl>
    </ProfileSection>
  );
}

/** The sub-products, the first six then Show all (owner 2026-10-31), each with its own mark. */
function Subproducts({ children }: { children: readonly ProductNode[] }) {
  const [expanded, setExpanded] = useState(false);
  if (children.length === 0) return null;
  const shown = expanded ? children : children.slice(0, SUBPRODUCTS_SHOWN);
  return (
    <ProfileSection slot="product-subproducts" title={L.subproducts}>
      <ul className="m-0 flex min-w-0 list-none flex-col p-0">
        {shown.map((child) => (
          <li key={child.documentId} className="min-w-0">
            <SurfaceLink
              href={usedInHref(child.documentId)}
              data-product={child.documentId}
              withoutIcon
              className={SUB_ROW}
            >
              <ProfileGlyph
                profile={{
                  // DG-338: the icon at the version the resolve names.
                  ...listedProductIcon(child),
                  kind: "product",
                  catalog: child.catalog,
                  iconCatalog: child.iconCatalog,
                }}
              />
              <span className="min-w-0 flex-1 break-words">{child.name}</span>
              <ChevronRight
                aria-hidden="true"
                className="ms-auto size-4 shrink-0 text-muted-foreground"
              />
            </SurfaceLink>
          </li>
        ))}
      </ul>
      {children.length > SUBPRODUCTS_SHOWN ? (
        <Button
          type="button"
          variant="link"
          className={`${TEXT_ACTION} self-start`}
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? L.showFewer : L.showAll(children.length)}
        </Button>
      ) : null}
    </ProfileSection>
  );
}

type UsesState =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; page: ProductUsesPage };

/**
 * The Used in block's one first-page read (counts and the first items); Retry asks again.
 * Remembered with the page (DG-338).
 */
function useProductUses(documentId: string): {
  uses: UsesState;
  retry: () => void;
} {
  const { state, retry } = usePageRead<ProductUsesPage>(
    ["product-uses", documentId],
    {
      read: (signal) =>
        managedClient().productUses(
          { documentId, limit: PRODUCT_USES_FIRST_PAGE },
          signal,
        ),
    },
  );
  return {
    uses: state.kind === "ready" ? { kind: "ready", page: state.value } : state,
    retry,
  };
}

/** Whether the facts column draws the Used in block (a failure keeps its Retry in place). */
function usesShown(uses: UsesState): boolean {
  return (
    uses.kind === "failed" ||
    (uses.kind === "ready" && hasProductUses(uses.page))
  );
}

/** View all: every use the reader may open, page by page, optionally with the sub-products'. */
function UsedInAll({
  documentId,
  names,
  hasChildren,
}: {
  documentId: string;
  names: ReadonlyMap<string, string>;
  hasChildren: boolean;
}) {
  const id = useId();
  const [subproducts, setSubproducts] = useState(false);
  const pager = useMemo(
    () =>
      createPager<ProductUseItem>(
        (cursor, signal) =>
          managedClient()
            .productUses(
              {
                documentId,
                subproducts,
                ...(cursor ? { cursor } : {}),
                limit: PRODUCT_USES_PAGE,
              },
              signal,
            )
            .then((page) => ({
              items: page.items.map(productUseItem),
              nextCursor: page.nextCursor,
            })),
        { timeoutMs: LOADER_TIMEOUT_MS },
      ),
    [documentId, subproducts],
  );
  const { items, cursor, status, error, emptyContinuation } =
    usePager<ProductUseItem>(pager);
  useEffect(() => {
    void pager.load();
    return () => pager.abort();
  }, [pager]);
  return (
    <div data-slot="product-used-in-all" className="flex flex-col gap-3">
      {hasChildren ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${id}-subproducts`}
            checked={subproducts}
            onCheckedChange={(value) => setSubproducts(value === true)}
          />
          <Label htmlFor={`${id}-subproducts`} className="font-normal">
            {U.subproducts}
          </Label>
        </div>
      ) : null}
      <UsedInBody
        items={items}
        toRow={(item) => productUseRow(item, names)}
        cursor={cursor}
        status={status}
        error={error}
        emptyContinuation={emptyContinuation}
        onRetry={() => void pager.retry()}
        onMore={() => void pager.load(true)}
      />
    </div>
  );
}

/**
 * The facts card's last block (owner mockup 2026-10-31): the server's counts in words, three
 * representative links and View all. No uses, no block; a failed read keeps Retry in place.
 */
function UsedIn({
  product,
  documentId,
  uses,
  retry,
}: {
  product: ResolvedProduct;
  documentId: string;
  uses: UsesState;
  retry: () => void;
}) {
  const names = useMemo(
    () =>
      new Map<string, string>([
        [documentId, product.name],
        ...product.children.map(
          (child) => [child.documentId, child.name] as const,
        ),
      ]),
    [documentId, product.name, product.children],
  );
  if (!usesShown(uses)) return null;
  if (uses.kind !== "ready")
    return (
      <ProfileSection
        slot="product-used-in"
        data-state="failed"
        title={U.heading}
      >
        <LocalFailure message={U.failed} onRetry={retry} />
      </ProfileSection>
    );
  const { page } = uses;
  const links = productUseLinks(page.items);
  const summary = page.counts ? productUsesSummary(page.counts) : "";
  const total = page.counts
    ? productUsesCountText(productUsesTotal(page.counts))
    : `${page.items.length}${page.nextCursor ? "+" : ""}`;
  return (
    <ProfileSection slot="product-used-in" data-state="ready" title={U.heading}>
      {summary ? (
        <Text variant="caption" tone="muted">
          {summary}
        </Text>
      ) : null}
      {links.length > 0 ? (
        <ul className="m-0 flex w-full min-w-0 list-none flex-col gap-1.5 p-0">
          {links.map((use) => (
            <li key={use.documentId} className="min-w-0">
              <SurfaceLink
                href={usedInHref(use.documentId)}
                data-use={use.documentId}
                className={`${LINK_ROW} font-semibold max-sm:min-h-11 ${QUIET_ROW}`}
              >
                <span className="truncate">{use.title}</span>
              </SurfaceLink>
            </li>
          ))}
        </ul>
      ) : null}
      {/* A trigger, so Escape and Close hand focus back to View all. */}
      <Dialog>
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="link"
            className={`${TEXT_ACTION} self-start`}
          >
            {U.viewAll(total)}
          </Button>
        </DialogTrigger>
        <DialogShell
          size="lg"
          variant="read-only"
          title={U.dialogTitle(product.name)}
          description={U.dialogDescription}
        >
          <UsedInAll
            documentId={documentId}
            names={names}
            hasChildren={product.children.length > 0}
          />
        </DialogShell>
      </Dialog>
    </ProfileSection>
  );
}

/**
 * A default as the page shows it: the resolved asset while the edited text still names it (a
 * default removed or replaced in the text leaves at once; the new one shows once resolved).
 */
function shownDefault(
  product: ResolvedProduct,
  slot: ProductDefaultSlot,
  draft: ProductDraft | null,
): ProductAsset | null {
  const asset = product.defaults[slot];
  if (draft === null || asset === null) return asset;
  return draft.defaults[slot] === asset.documentId ? asset : null;
}

/**
 * Under the header (owner review 2026-11-02, "a document with a margin"): the text column, read
 * like a document, with the illustration, the documentation, the presentation and the pictures,
 * each under its eyebrow; and beside it, from 58 rem of the page's width, the margin column with
 * a hairline at its left: people, the product facts with the catalog entry, the sub-products and
 * Used in. Below 58 rem the margin follows the text under a rule, and the header's jump link
 * leads to it. Reading and editing keep the one layout. Nothing shows twice.
 *
 * A part that is not set leaves no hint for a reader (owner 2026-10-31): a bare product shows its
 * header alone; for a person who may edit it, one quiet sentence says what Edit adds. In edit
 * mode the set parts keep their place and the parts not set wait as one quiet list of rows with
 * Choose… and New… (`SlotSection`, `GalleryEditor`).
 */
function ProductBody({
  header,
  product,
  documentId,
  uses,
  retryUses,
  editing,
  canEdit,
}: {
  /** The page's header: it heads the text column, so the margin starts on the title's line. */
  header: ReactNode;
  product: ResolvedProduct;
  documentId: string;
  uses: UsesState;
  retryUses: () => void;
  editing: ProductEditing | null;
  /** The person may edit the file (the top bar offers Edit). */
  canEdit: boolean;
}) {
  const draft = editing?.draft ?? null;
  const illustration = shownDefault(product, "illustration", draft);
  const documentation = shownDefault(product, "documentation", draft);
  const presentation = shownDefault(product, "presentation", draft);
  const main = editing !== null || hasMainContent(product);
  const facts = editing !== null || hasFacts(product) || usesShown(uses);
  if (!main && !facts)
    return (
      <>
        {header}
        {canEdit ? (
          <p
            data-slot="product-empty"
            className="m-0 max-w-[48ch] text-body text-muted-foreground"
          >
            {L.nothingYet}
          </p>
        ) : null}
      </>
    );
  const illustrationFigure = illustration ? (
    <FigureOrderScope at={0}>
      <Illustration asset={illustration} />
    </FigureOrderScope>
  ) : null;
  const documentationPart = documentation ? (
    <FigureOrderScope at={1}>
      {editing ? (
        <div data-slot="product-documentation" className="min-w-0">
          <InlineDocument asset={documentation} retry />
        </div>
      ) : (
        <Documentation asset={documentation} />
      )}
    </FigureOrderScope>
  ) : null;
  const slotBodies: Record<MainSlot, ReactNode> = {
    illustration: illustrationFigure,
    documentation: documentationPart,
    presentation: presentation ? (
      <PresentationLink asset={presentation} />
    ) : null,
  };
  // While editing, a part is set when the edited text names it (as its row says).
  const isSet = (slot: MainSlot) =>
    draft !== null && draft.defaults[slot] !== null;
  const gallerySet = draft !== null && draft.gallery.length > 0;
  const slotSection = (slot: MainSlot, editor: ProductEditing) => (
    <SlotSection
      key={slot}
      slot={slot}
      editing={editor}
      resolved={product.defaults[slot]}
    >
      {slotBodies[slot]}
    </SlotSection>
  );
  return (
    <div
      data-slot="product-body"
      data-editing={editing ? "" : undefined}
      className={facts ? PROFILE_COLUMNS : "grid min-w-0 grid-cols-1 gap-y-8"}
    >
      <div className="flex min-w-0 flex-col gap-11">
        {header}
        {main ? (
          <div
            data-slot="product-main"
            className="flex min-w-0 flex-col gap-11"
          >
            {editing ? (
              <>
                {MAIN_SLOTS.filter(isSet).map((slot) =>
                  slotSection(slot, editing),
                )}
                {gallerySet ? (
                  <GalleryEditor
                    editing={editing}
                    gallery={product.gallery}
                    title={L.gallery}
                  />
                ) : null}
                {!MAIN_SLOTS.every(isSet) || !gallerySet ? (
                  <div
                    data-slot="product-empty-slots"
                    className="flex min-w-0 flex-col border-b border-rule"
                  >
                    {MAIN_SLOTS.filter((slot) => !isSet(slot)).map((slot) =>
                      slotSection(slot, editing),
                    )}
                    {!gallerySet ? (
                      <GalleryEditor
                        editing={editing}
                        gallery={product.gallery}
                        title={L.gallery}
                      />
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : (
              <>
                {illustrationFigure ? (
                  <ProfileSection variant="eyebrow" title={L.illustration}>
                    {illustrationFigure}
                  </ProfileSection>
                ) : null}
                {documentationPart}
                {presentation ? (
                  <ProfileSection
                    slot="product-presentation"
                    variant="eyebrow"
                    title={L.presentation}
                  >
                    <PresentationLink asset={presentation} />
                  </ProfileSection>
                ) : null}
                {product.gallery.length > 0 ? (
                  <FigureOrderScope at={2}>
                    <Gallery gallery={product.gallery} />
                  </FigureOrderScope>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
      {facts ? (
        <aside
          id="product-facts"
          data-slot="product-facts"
          tabIndex={-1}
          aria-label={L.factsJump}
          className={cn(PROFILE_MARGIN_PANEL, PROFILE_MARGIN_BESIDE)}
        >
          {editing ? (
            <>
              <PeopleEditor editing={editing} people={product.people} />
              <FactsEditor
                editing={editing}
                catalog={
                  product.catalog ? (
                    <CatalogRow
                      catalog={product.catalog}
                      fallback={product.name}
                    />
                  ) : null
                }
              />
              <SubproductsEditor editing={editing} shown={product.children} />
            </>
          ) : (
            <>
              <People product={product} />
              <ProductFacts product={product} />
              <Subproducts children={product.children} />
            </>
          )}
          <UsedIn
            product={product}
            documentId={documentId}
            uses={uses}
            retry={retryUses}
          />
        </aside>
      ) : null}
    </div>
  );
}

function jumpToFacts(from: HTMLElement) {
  const aside = from
    .closest("[data-slot='product-page']")
    ?.querySelector<HTMLElement>("[data-slot='product-facts']");
  if (!aside) return;
  aside.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block: "start",
  });
  aside.focus({ preventScroll: true });
}

/** The quiet line under the title: the owner with their avatar, and when it last changed. */
export function Byline({ resolved }: { resolved: ProductResolved }) {
  const owner = resolved.document.owner;
  const updated = updatedOn(
    resolved.document.updatedAt ??
      ("publishedAt" in resolved.document
        ? resolved.document.publishedAt
        : undefined),
  );
  const items = [
    owner?.displayName,
    updated ? L.updated(updated) : null,
  ].filter((item): item is string => Boolean(item));
  if (items.length === 0) return null;
  return (
    <p
      data-part="byline"
      className="m-0 flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground"
    >
      {owner ? (
        <PersonButton
          person={{ subjectId: owner.id, name: owner.displayName }}
          place="owner"
          line={L.ownerLine}
        />
      ) : null}
      {items.map((item, index) => (
        <span key={index}>
          {index > 0 ? (
            <span aria-hidden="true" className="me-2">
              ·
            </span>
          ) : null}
          {item}
        </span>
      ))}
    </p>
  );
}

function ProductPageContent({
  resolved,
  documentId,
  editing,
  canEdit,
  notice,
}: {
  resolved: ProductResolved;
  documentId: string;
  /** The page is the Form; null while it is only read. */
  editing: ProductEditing | null;
  /** The person may edit the file (the top bar offers Edit). */
  canEdit: boolean;
  notice: string | null;
}) {
  const { product } = resolved;
  const icon = shownDefault(product, "icon", editing?.draft ?? null);
  const { uses, retry: retryUses } = useProductUses(documentId);
  const jump =
    editing !== null ||
    ((hasFacts(product) || usesShown(uses)) && hasMainContent(product));
  const summary = editing ? editing.draft.summary : product.summary;
  const header = (
    <ProfileHeader
      layout="stacked"
      logoTile={editing === null}
      logo={
        editing ? (
          <IconMenu
            editing={editing}
            catalog={product.catalog?.reference ?? null}
          />
        ) : (
          <ProfileGlyph
            mark="any"
            profile={{
              iconDocumentId:
                icon !== null && icon.status !== "restricted"
                  ? icon.documentId
                  : null,
              iconPublicationId: icon?.publicationId ?? null,
              // DG-338: the version the resolve named, read in one request.
              iconVersion: icon !== null ? assetVersion(icon) : null,
              kind: "product",
              catalog: product.catalog?.reference ?? null,
              iconCatalog: product.iconCatalog,
            }}
          />
        )
      }
      title={
        editing ? (
          <NameField editing={editing} />
        ) : (
          // DG-311 (supervisor review 2026-11-02): a document's title (`document-hero.tsx`),
          // whose type the Web grid's title rule gives it.
          <h1
            data-part="title"
            className="min-w-0 break-words text-display text-balance"
          >
            {product.name}
          </h1>
        )
      }
      summary={
        editing ? (
          <SummaryField editing={editing} />
        ) : summary ? (
          // The hero's dek: the Web grid's dek rule gives it its type.
          <Text
            variant="lead"
            tone="muted"
            data-part="dek"
            className="max-w-prose break-words"
          >
            {summary}
          </Text>
        ) : null
      }
      meta={
        <>
          <Byline resolved={resolved} />
          {jump ? (
            // Below 58 rem the margin follows the text: the way there from the top.
            <Button
              type="button"
              variant="link"
              className={`${TEXT_ACTION} self-start max-sm:min-h-11 @min-[58rem]:hidden`}
              onClick={(event) => jumpToFacts(event.currentTarget)}
            >
              {L.factsJump}
              <ArrowDown aria-hidden="true" />
            </Button>
          ) : null}
        </>
      }
    />
  );
  return (
    <>
      {notice ? (
        <Alert variant="destructive" role="alert" data-slot="product-notice">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      <ProductBody
        header={header}
        product={product}
        documentId={documentId}
        uses={uses}
        retryUses={retryUses}
        editing={editing}
        canEdit={canEdit}
      />
    </>
  );
}

const PRODUCT_TEXT_LABELS = {
  unreadable:
    "The product file cannot be read as it stands. Fix it in Source; the page shows the last version that could be read.",
  unwritable:
    "This change could not be written into the product file. Fix the file in Source first.",
} as const;

/** The last draft that could be read, so a half-typed Source line does not empty the page. */
function useDraft(text: string): { draft: ProductDraft; unreadable: boolean } {
  const good = useRef<ProductDraft | null>(null);
  return useMemo(() => {
    const draft = readProductDraft(text);
    if (draft.problem === null) {
      good.current = draft;
      return { draft, unreadable: false };
    }
    return { draft: good.current ?? draft, unreadable: true };
  }, [text]);
}

export default function ProductPage({
  path,
  form,
  readOnly,
}: ProfilePageProps) {
  const shown = useShownManagedDocument(path);
  const document = shown?.document ?? null;
  const { resolved, retry } = useProductResolved(
    document?.id ?? null,
    `${document?.headRevisionId ?? ""}|${document?.publicationId ?? ""}`,
  );
  const text = useMarkdownText();
  const { draft, unreadable } = useDraft(text);
  const [notice, setNotice] = useState<string | null>(null);
  const { pick, dialog } = usePickDocument(document?.id ?? null);
  const edit = form && !readOnly && !unreadable;
  const editing = useMemo<ProductEditing | null>(
    () =>
      edit && document
        ? {
            draft,
            documentId: document.id,
            folderId: document.folderId,
            settled: shown?.settled ?? false,
            write: (change) => {
              const next = change(markdownTextStore.get().text);
              if (next === null) {
                setNotice(PRODUCT_TEXT_LABELS.unwritable);
                return;
              }
              setNotice(null);
              markdownTextActions.setText(next);
            },
            pick: (field) => pick(productPickRequest(field, document.folderId)),
          }
        : null,
    [edit, document, draft, shown?.settled, pick],
  );
  if (!document) return null;
  const shownNotice =
    notice ?? (form && unreadable ? PRODUCT_TEXT_LABELS.unreadable : null);
  return (
    <FigureLightboxProvider>
      <ProductPageView
        documentId={document.id}
        resolved={resolved}
        retry={retry}
        editing={editing}
        canEdit={!readOnly}
        notice={shownNotice}
      />
      {editing ? dialog : null}
    </FigureLightboxProvider>
  );
}

/** The page itself, once its product file is known: the resolved product, or its read's state. */
function ProductPageView({
  documentId,
  resolved,
  retry,
  editing,
  canEdit,
  notice,
}: {
  documentId: string;
  resolved: Resolved;
  retry: () => void;
  editing: ProductEditing | null;
  canEdit: boolean;
  notice: string | null;
}) {
  // DG-338: the documentation shown inline changed elsewhere: ask the resolve again.
  useDocumentChanges(
    [
      resolved.kind === "ready"
        ? shownDefault(
            resolved.value.product,
            "documentation",
            editing?.draft ?? null,
          )?.documentId
        : null,
    ],
    retry,
  );
  return (
    <ProfilePageFrame
      kind="product"
      slot="product-page"
      label={
        resolved.kind === "ready" ? resolved.value.product.name : undefined
      }
      form={editing !== null}
      width="document"
      busy={resolved.kind === "loading"}
    >
      {resolved.kind === "ready" ? (
        <ProductPageContent
          resolved={resolved.value}
          documentId={documentId}
          editing={editing}
          canEdit={canEdit}
          notice={notice}
        />
      ) : resolved.kind === "failed" ? (
        <StatePanel
          kind="error"
          title={L.failed}
          actions={
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              {L.retry}
            </Button>
          }
        />
      ) : (
        <StatePanel kind="loading" title={L.loading} />
      )}
    </ProfilePageFrame>
  );
}

/**
 * DG-318: the product's page as a link's Preview draws it: the same page, only read. It shows
 * the server's resolved product for `documentId` (the revision the reader sees), with no Form,
 * no edit controls and not the sentence that invites an editor to fill a bare product.
 */
export function ProductReadingPage({ documentId }: { documentId: string }) {
  const { resolved, retry } = useProductResolved(documentId, documentId);
  return (
    <FigureLightboxProvider>
      <ProductPageView
        documentId={documentId}
        resolved={resolved}
        retry={retry}
        editing={null}
        canEdit={false}
        notice={null}
      />
    </FigureLightboxProvider>
  );
}

/**
 * DG-252: `:::gallery`, figures shown together (RS-20 contract §1). Its children are image,
 * diagram, story and element leaves (`GALLERY_ITEMS`); a story written without a step stands in
 * it as one tile per step (P7, `expands: "steps"`, drawn by `story-figure.tsx`). Every figure in
 * a gallery opens in the lightbox as one sequence (`FigureGalleryScope`).
 *
 * - `style=grid` (the default): tiles in `columns` columns (2, 3 or 4; at most two below the
 *   phone breakpoint).
 * - `style=feature`: the brand-ui `BentoGrid`, the first tile a 2×2 lead.
 * - `style=strip`: expanding panels composed here: one panel open (the first, then the one last
 *   chosen), each other a narrow spine with its label; hover or focus widens a panel, a click
 *   opens it, a click on the open one opens its figure. Below the phone breakpoint the panels
 *   are stacked cards (owner decision 2026-10-25, `GALLERY_PHONE_FORMS`).
 *
 * Every style reads its container (`container: atlas-gallery`, contract §6), never the viewport.
 * On paper the gallery is the figure sequence form it prints in (`data-print-form`,
 * `galleryPrintForm`): `sheet` 2-up, `feature` the lead at print width and the rest 2-up,
 * `sequence` one figure per page, and `adaptive` (a strip) feature until the laid-out pages show
 * a panel taller than 55% of the page (`paged-layout.ts`). The root is not a `<figure>`, which
 * the print frame keeps whole on one page.
 */
import { BentoGrid, BentoGridItem, cn } from "@elabs-ai/components-ui";
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { galleryPrintForm } from "../document-web/web-layout";
import { useFigureDisplay } from "../figures/figure-display";
import { figureMarks, useGalleryNumber } from "../document-web/figure-numbers";
import { useWebBlock } from "../document-web/web-block-context";
import { FigureGalleryScope, useOpenFigure } from "../figures/figure-lightbox";

export const GALLERY_LABELS = {
  gallery: "Gallery",
} as const;

export type GalleryStyle = "grid" | "feature" | "strip";

/** The written `style` and `columns` as the gallery draws them (contract §1 defaults). */
export function galleryLayout(attributes: Record<string, string>): {
  style: GalleryStyle;
  columns: 2 | 3 | 4;
} {
  const style =
    attributes.style === "feature" || attributes.style === "strip"
      ? attributes.style
      : "grid";
  const columns =
    attributes.columns === "2" ? 2 : attributes.columns === "4" ? 4 : 3;
  return { style, columns };
}

interface GalleryState {
  style: GalleryStyle;
  paper: boolean;
  /** The strip's open panel (`<item>.<step>`); null: the first. */
  open: string | null;
  setOpen: (key: string) => void;
}

const GalleryContext = createContext<GalleryState | null>(null);

/** One item of a gallery: where it stands, and the label its tile shows. */
export interface GalleryItem {
  /** The item's place among the gallery's items (0-based). */
  index: number;
  label?: string;
  sub?: string;
  /** A story without a step: it draws one tile per step itself. */
  expands?: boolean;
}

const GalleryItemContext = createContext<GalleryItem | null>(null);

/** The gallery item the content below stands in; null outside a gallery. */
export function useGalleryItem(): GalleryItem | null {
  return useContext(GalleryItemContext);
}

export function GalleryBlock({
  at,
  attributes,
  rest,
  children,
}: {
  /** Where the gallery starts in the text: its figures' sequence. */
  at: number | undefined;
  attributes: Record<string, string>;
  /** Anything inside that is not an item (the grammar reports it), drawn after the tiles. */
  rest?: ReactNode;
  /** The items (`GalleryItemView`s). */
  children: ReactNode;
}) {
  const paper = useFigureDisplay().paper === true;
  const { style, columns } = galleryLayout(attributes);
  const [open, setOpen] = useState<string | null>(null);
  const state = useMemo<GalleryState>(
    () => ({ style, paper, open, setOpen }),
    [style, paper, open],
  );
  const caption = attributes.caption || undefined;
  // DG-374: in the Web presentation the gallery is one numbered figure (the figures tab lists it).
  const ref = useRef<HTMLDivElement>(null);
  const web = useWebBlock();
  const number = useGalleryNumber(
    ref,
    web?.role === "gallery" && !paper ? web.block : null,
  );
  const items =
    style === "feature" && !paper ? (
      <BentoGrid className="atlas-gallery__items">{children}</BentoGrid>
    ) : (
      <div className="atlas-gallery__items">{children}</div>
    );
  return (
    <div
      ref={ref}
      role="group"
      aria-label={caption ?? GALLERY_LABELS.gallery}
      data-slot="document-gallery"
      {...figureMarks(number, caption)}
      data-style={style}
      data-columns={columns}
      data-print-form={galleryPrintForm(attributes)}
      data-paper={paper ? "true" : undefined}
      className="atlas-gallery"
    >
      <GalleryContext.Provider value={state}>
        {at === undefined ? (
          items
        ) : (
          <FigureGalleryScope at={at}>{items}</FigureGalleryScope>
        )}
      </GalleryContext.Provider>
      {rest}
      {caption ? <p className="atlas-gallery__caption">{caption}</p> : null}
    </div>
  );
}

/** One item: its tile, or (a story without a step) the story's own tiles. */
export function GalleryItemView({
  item,
  children,
}: {
  item: GalleryItem;
  children: ReactNode;
}) {
  return (
    <GalleryItemContext.Provider value={item}>
      {item.expands ? (
        children
      ) : (
        <GalleryTile label={item.label} sub={item.sub}>
          {children}
        </GalleryTile>
      )}
    </GalleryItemContext.Provider>
  );
}

/**
 * One tile: a figure with its label. `step` is a story step's place when the item draws one tile
 * per step. Outside a gallery it draws its content alone.
 */
export function GalleryTile({
  label,
  sub,
  step,
  children,
}: {
  label?: string;
  sub?: string;
  step?: number;
  children: ReactNode;
}) {
  const gallery = useContext(GalleryContext);
  const item = useContext(GalleryItemContext);
  const openFigure = useOpenFigure();
  if (!gallery || !item) return <>{children}</>;
  const key = `${item.index}.${step ?? 0}`;
  const lead = key === "0.0";
  const strip = gallery.style === "strip" && !gallery.paper;
  const open = strip && key === (gallery.open ?? "0.0");
  const onClick = (event: MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("a, button")) return;
    if (strip && !open) {
      gallery.setOpen(key);
      return;
    }
    const id = event.currentTarget
      .querySelector<HTMLElement>("[data-figure-id]")
      ?.getAttribute("data-figure-id");
    if (id && openFigure) openFigure(id);
  };
  const text = label ? (
    <div className="atlas-gallery__text">
      <p className="atlas-gallery__label">{label}</p>
      {sub ? <p className="atlas-gallery__sub">{sub}</p> : null}
    </div>
  ) : null;
  const inner = (
    <>
      <div className="atlas-gallery__media">{children}</div>
      {strip && label ? (
        <span aria-hidden="true" className="atlas-gallery__spine">
          {label}
        </span>
      ) : null}
      {text}
    </>
  );
  const props = {
    "data-slot": "gallery-tile",
    "data-open": open ? "true" : undefined,
    "data-lead": lead ? "true" : undefined,
    onClick,
  };
  if (gallery.style === "feature" && !gallery.paper)
    return (
      <BentoGridItem
        {...props}
        size={lead ? "lg" : "sm"}
        className={cn("atlas-gallery__tile")}
      >
        {inner}
      </BentoGridItem>
    );
  return (
    <div {...props} className="atlas-gallery__tile">
      {inner}
    </div>
  );
}

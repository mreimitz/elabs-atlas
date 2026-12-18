/**
 * DG-251 (RS-20 contract §8, concept §3.6): every figure the Web presentation draws can be
 * expanded. Each figure root carries `data-figure-id` (`figure-ids.ts`), is focusable (Enter
 * expands) and holds a faint corner control (`Maximize2`, "Expand"): hidden until the figure is
 * hovered or holds focus on a wide pointer, always shown on a coarse one, never printed. The
 * figures register here; `figure-lightbox-dialog.tsx` numbers them and draws the lightbox (kept
 * apart: it draws through `render-figure.tsx`, which the figures themselves are drawn by).
 * Outside the Web presentation nothing here draws: the hooks answer `null`.
 *
 * Owner report 2026-11-03 ("when i click an image, it shouldnt open in a new tab but as a modal
 * popup in general, everywhere"): a picture opens in the lightbox on a click too, not only on
 * Enter or its control (`figureRootProps`), and every read surface that shows pictures provides
 * the lightbox: a profile page (a project's, a product's), a research bundle's preview and the
 * Pages view (`PagedView`, whose pages are static copies: it opens a picture through
 * `usePresentPicture`). There a provider may hold pictures only (`figures="pictures"`), so a
 * diagram keeps how it was drawn. A gallery tile opens its picture itself (`gallery-block.tsx`).
 * No editor provides it, so a picture in an editor opens nothing and is selected as before.
 */
import { Maximize2 } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { IconButton, cn } from "@elabs-ai/components-ui";
import {
  IllustrationOrImage,
  type IllustrationSlots,
} from "../../illustration/inline";
import type { BoardScope } from "../../spec/whiteboard-embed-scope.mjs";
import { useFigureDisplay } from "./figure-display";
import {
  gallerySequence,
  type FigurePlace,
  type FigureRegistration,
} from "./figure-ids";
import type { FigureRequest } from "./render-figure";

export const FIGURE_LIGHTBOX_LABELS = {
  expand: "Expand",
  openInAtlas: "Open in Atlas",
  sequence: "Figures",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  fit: "Fit to screen",
  zoom: "Zoom",
  /** The top bar's position in a sequence. */
  position: (at: number, count: number) => `${at} / ${count}`,
  /** What a screen reader hears when a sequence moves. */
  announce: (at: number, count: number, title: string) =>
    `${at} of ${count}: ${title}`,
} as const;

/** One figure as the lightbox draws it. */
export interface FigureSlide {
  /** The dialog's title: the figure's own, else its alternative text. */
  title?: string;
  caption?: string;
  /** Where the figure comes from (the referenced part, its status). */
  provenance?: string;
  /** "Open in Atlas" for a reference. */
  href?: string | null;
  picture:
    | { kind: "figure"; request: FigureRequest; alt: string }
    | { kind: "image"; src: string; alt: string; slots?: IllustrationSlots }
    /** DG-540: a placed board, drawn from its pinned text (`whiteboard-sheet-slot.tsx`). */
    | {
        kind: "board";
        text: string;
        scope: BoardScope | null;
        boardId: string;
        publicationId: string | null;
        alt: string;
      };
}

export interface Entry {
  registration: FigureRegistration;
  slides: readonly FigureSlide[];
  /** Still being read: how many figures it draws is not known yet. */
  pending: boolean;
}

export interface Registry {
  register: (token: string, entry: Entry | null) => void;
  places: ReadonlyMap<string, readonly FigurePlace[]>;
  open: (id: string) => void;
  /** Which figures register: every one (the Web presentation), or pictures only. */
  figures: "all" | "pictures";
  /** Opens one picture that is not registered (a static copy: the Pages view's). */
  present: (slide: FigureSlide) => void;
}

export const RegistryContext = createContext<Registry | null>(null);

/** The start offsets of the includes the figures below sit in (`FigureOrderScope`). */
const OrderContext = createContext<readonly number[]>([]);

/** DG-252: the gallery the figures below stand in; all its figures open as one sequence. */
export const FigureSequenceContext = createContext<string | undefined>(
  undefined,
);

/** The figures below sit in the include starting at `at`: they follow it in document order. */
export function FigureOrderScope({
  at,
  children,
}: {
  at: number;
  children: ReactNode;
}) {
  const outer = useContext(OrderContext);
  const order = useMemo(() => [...outer, at], [outer, at]);
  return (
    <OrderContext.Provider value={order}>{children}</OrderContext.Provider>
  );
}

/**
 * DG-252: the figures below stand in the gallery starting at `at`; they open as one sequence
 * (`gallerySequence`), apart from every other gallery's and from those of other includes.
 */
export function FigureGalleryScope({
  at,
  children,
}: {
  at: number;
  children: ReactNode;
}) {
  const outer = useContext(OrderContext);
  const sequence = useMemo(() => gallerySequence([...outer, at]), [outer, at]);
  return (
    <FigureSequenceContext.Provider value={sequence}>
      {children}
    </FigureSequenceContext.Provider>
  );
}

/** Opens one unregistered picture in the lightbox; `null` where no lightbox is provided. */
export function usePresentPicture(): ((slide: FigureSlide) => void) | null {
  return useContext(RegistryContext)?.present ?? null;
}

/**
 * The address the Pages view's static copy of a picture opens (`data-picture-src`, read by
 * `pagedPicture` in `paged-view.tsx`): `src` on the paper of a page that has a lightbox, else
 * undefined, so no other view (an editor, an export, the print document) draws the mark.
 */
export function usePagedPictureMark(
  at: number | undefined,
  src: string,
): string | undefined {
  const registry = useContext(RegistryContext);
  const paper = useFigureDisplay().paper === true;
  return registry !== null && paper && at !== undefined && src
    ? src
    : undefined;
}

/** DG-252: opens the figure with this id in the lightbox; `null` outside the Web presentation. */
export function useOpenFigure(): ((id: string) => void) | null {
  const registry = useContext(RegistryContext);
  const paper = useFigureDisplay().paper === true;
  return registry && !paper ? registry.open : null;
}

/** Whether the figures below are the Web presentation's (they can be expanded). */
export function useWebFigureHost(): boolean {
  return useContext(RegistryContext)?.figures === "all";
}

/** What a figure root needs: its id, focus and Enter, and the control's group. */
export interface WebFigure {
  readonly id: string;
  readonly open: () => void;
  /** A picture: a click on it opens it too (owner report 2026-11-03). */
  readonly picture?: true;
}

/**
 * Registers the figures one directive draws (`slides`, in order; `null` while it is read) at
 * `at`, its start offset, and answers each one's id and opener; `null` outside the Web
 * presentation, without an offset, or before the registration is in. `picture`: the figure is a
 * picture, which also registers where the lightbox holds pictures only.
 */
export function useWebFigures(
  at: number | undefined,
  slides: readonly FigureSlide[] | null,
  { picture = false }: { picture?: boolean } = {},
): readonly WebFigure[] | null {
  const registry = useContext(RegistryContext);
  const prefix = useContext(OrderContext);
  const sequence = useContext(FigureSequenceContext);
  const paper = useFigureDisplay().paper === true;
  const token = useId();
  const active =
    registry !== null &&
    at !== undefined &&
    !paper &&
    (picture || registry.figures === "all");
  const order = useMemo(
    () => (at === undefined ? [] : [...prefix, at]),
    [prefix, at],
  );
  const latest = useRef(slides);
  latest.current = slides;
  // Registered again only when what it draws changes, not on every render.
  const key = active ? JSON.stringify([order, sequence, slides]) : null;
  const register = registry?.register;
  useEffect(() => {
    if (!register || key === null) return;
    const shown = latest.current;
    register(token, {
      registration: {
        order,
        count: shown ? shown.length : 1,
        ...(sequence ? { sequence } : {}),
      },
      slides: shown ?? [],
      pending: shown === null,
    });
    return () => register(token, null);
    // `order` and `sequence` are in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [register, token, key]);
  const places = active ? registry.places.get(token) : undefined;
  const open = registry?.open;
  return useMemo(
    () =>
      places && open && slides
        ? places.map((place) => ({
            id: place.id,
            open: () => open(place.id),
            ...(picture ? { picture: true as const } : {}),
          }))
        : null,
    [places, open, slides, picture],
  );
}

/** What keeps its own click over a picture (a link, a button, an illustration's part). */
const OWN_CLICK =
  'a, button, input, select, textarea, [role="button"], [data-part]';

/**
 * Whether a click on a picture root opens it: a plain primary click, not on something inside
 * that has its own, not the end of a text selection, and not inside a gallery tile (the tile
 * opens it, or first opens its strip panel).
 */
export function opensPicture(event: MouseEvent<HTMLElement>): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return false;
  const root = event.currentTarget;
  const target = event.target;
  // A picture an author put in a link follows the link.
  if (target instanceof Element) {
    const own = target.closest(OWN_CLICK);
    if (own && own !== root) return false;
  }
  if (root.closest('[data-slot="gallery-tile"]')) return false;
  const selection = root.ownerDocument.defaultView?.getSelection?.();
  return !selection || selection.isCollapsed;
}

/**
 * The figure root's attributes: its id, focus, Enter to expand, and the control's group; a
 * picture's opens on a click too (`data-figure-picture`, a zoom-in pointer: `index.css`).
 */
export function figureRootProps(figure: WebFigure | null | undefined) {
  if (!figure) return {};
  return {
    "data-figure-id": figure.id,
    tabIndex: 0,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === "Enter" && event.target === event.currentTarget) {
        event.preventDefault();
        figure.open();
      }
    },
    ...(figure.picture
      ? {
          "data-figure-picture": "",
          onClick: (event: MouseEvent<HTMLElement>) => {
            if (!opensPicture(event)) return;
            event.preventDefault();
            figure.open();
          },
        }
      : {}),
  };
}

/** The class a figure root adds so its control can show on hover and focus. */
export const FIGURE_ROOT_CLASS = "group/figure relative";

/** The faint corner control (concept §3.6: as faint as the contents panel's corner button). */
export function FigureExpandControl({
  figure,
}: {
  figure: WebFigure | null | undefined;
}) {
  if (!figure) return null;
  return (
    <div
      data-slot="figure-expand"
      className="absolute end-2 top-2 z-[5] rounded-lg border border-border-strong bg-surface-elevated opacity-0 transition-opacity duration-fast group-hover/figure:opacity-100 group-focus-within/figure:opacity-100 pointer-coarse:opacity-100 focus-within:opacity-100 print:hidden"
    >
      <IconButton
        variant="ghost"
        size="icon-sm"
        icon={<Maximize2 aria-hidden="true" />}
        label={FIGURE_LIGHTBOX_LABELS.expand}
        className="pointer-coarse:size-11"
        onClick={(event) => {
          event.stopPropagation();
          figure.open();
        }}
      />
    </div>
  );
}

/** The figure a picture is in the Web presentation (`at`: where it starts in the text). */
export function usePictureFigure(
  at: number | undefined,
  picture: {
    src: string;
    alt: string;
    slots?: IllustrationSlots;
    title?: string;
    caption?: ReactNode;
    /** DG-314: the line under the caption in the full-size view (an Image asset's credit). */
    provenance?: string;
    /** The picture's own page ("Open in Atlas"), when it is an Image asset. */
    href?: string | null;
  },
): WebFigure | null {
  const { src, alt, slots, title, caption, provenance, href } = picture;
  const text = typeof caption === "string" ? caption : undefined;
  const slides = useMemo<FigureSlide[]>(
    () => [
      {
        title,
        caption: text,
        ...(provenance ? { provenance } : {}),
        ...(href ? { href } : {}),
        picture: { kind: "image", src, alt, ...(slots ? { slots } : {}) },
      },
    ],
    [src, alt, slots, title, text, provenance, href],
  );
  return useWebFigures(at, slides, { picture: true })?.[0] ?? null;
}

/** A picture without a frame (a Markdown image): expandable in the Web presentation. */
export function ExpandablePicture({
  at,
  src,
  alt,
  slots,
  href,
  className,
}: {
  at: number | undefined;
  src: string;
  alt: string;
  slots?: IllustrationSlots;
  /** The picture's own page ("Open in Atlas"), when it is an Image asset. */
  href?: string | null;
  className?: string;
}) {
  const figure = usePictureFigure(at, { src, alt, slots, href });
  const mark = usePagedPictureMark(at, src);
  const image = (
    <IllustrationOrImage
      src={src}
      alt={alt}
      slots={slots}
      loading="lazy"
      className={className}
    />
  );
  if (!figure)
    return mark ? (
      <span data-picture-src={mark} className="contents">
        {image}
      </span>
    ) : (
      image
    );
  return (
    <span
      data-slot="web-picture"
      {...figureRootProps(figure)}
      className={cn(FIGURE_ROOT_CLASS, "inline-block max-w-full")}
    >
      {image}
      <FigureExpandControl figure={figure} />
    </span>
  );
}

/**
 * Owner report 2026-11-03: a picture tile of a read page (a project's gallery) as a button that
 * opens the picture in the lightbox, with the tiles of its gallery (`FigureGalleryScope`) as one
 * sequence; "Open in Atlas" there goes to the picture's own page (`href`). It waits, disabled,
 * until the picture is read (`src`); without a lightbox around it, it is a plain tile.
 */
export function PictureFigureButton({
  at,
  src,
  alt,
  title,
  caption,
  provenance,
  href,
  label,
  className,
  children,
  ...data
}: {
  /** Its place among the page's pictures. */
  at: number;
  src: string | null;
  alt: string;
  title?: string;
  caption?: string;
  /** DG-314: the line under the caption in the full-size view (an Image asset's credit). */
  provenance?: string;
  href?: string | null;
  /** The button's name. */
  label: string;
  className?: string;
  children: ReactNode;
} & { [attribute: `data-${string}`]: string | undefined }) {
  const figure = usePictureFigure(src ? at : undefined, {
    src: src ?? "",
    alt,
    title,
    caption,
    provenance,
    href,
  });
  if (useContext(RegistryContext) === null)
    return (
      <div {...data} className={className}>
        {children}
      </div>
    );
  return (
    <button
      type="button"
      {...data}
      data-figure-id={figure?.id}
      data-figure-picture=""
      aria-label={label}
      disabled={!figure}
      className={cn(
        "cursor-zoom-in appearance-none border-0 bg-transparent p-0 text-start text-inherit focus-visible:focus-ring disabled:cursor-default",
        className,
      )}
      onClick={() => figure?.open()}
    >
      {children}
    </button>
  );
}

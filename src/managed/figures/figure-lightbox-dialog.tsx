/**
 * DG-251 (RS-20 contract §8): the Web presentation's figures (`figure-lightbox.tsx`) numbered
 * in document order, and the lightbox they expand into: `FigureLightbox`, an `ExpandDialog`
 * with the figure drawn again through `render-figure.tsx` at the dialog's width (a diagram stays
 * vector, with its lens, look and a story step's camera, dim and callouts), its title, caption
 * and provenance under it, and "Open in Atlas" when it is a reference. A story chapter's steps
 * (and, with DG-252, a gallery's items) open as one `Carousel`: dots, looping, arrow keys and
 * swipe, the slides beside the current one smaller and fainter; a figure on its own has no
 * arrows or dots.
 *
 * The open figure is in the page address (`&figure=<id>`): opening writes it, closing (Escape,
 * the backdrop, the close button) clears it, and a page loaded with it opens that figure once
 * every figure before it is known (a story's steps are read first).
 *
 * Owner report 2026-11-03: every read surface provides it (`figure-lightbox.tsx`). A provider
 * inside another one that holds as much adds nothing (the outer one holds the figures and the
 * address); one may hold pictures only (`figures="pictures"`), and one for every figure inside
 * such a one holds its own (the outer one keeps what stands outside it). A picture that is not registered (the Pages
 * view's static copy) opens alone (`present`), outside the address.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  Suspense,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Maximize,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  Button,
  Carousel,
  CarouselContent,
  CarouselItem,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Text,
  cn,
  useLocale,
  type CarouselApi,
} from "@elabs-ai/components-ui";
import { SurfaceLink } from "../../interaction/surface-link";
import { navigate, useRoute, type Route } from "../../routes/use-hash";
import { IllustrationOrImage } from "../../illustration/inline";
import { FigureDisplayContext, useFigureDisplay } from "./figure-display";
import { compareOrder, figurePlaces } from "./figure-ids";
import {
  FIGURE_LIGHTBOX_LABELS,
  RegistryContext,
  type Entry,
  type FigureSlide,
  type Registry,
} from "./figure-lightbox";
import { useFigure } from "./render-figure";
import { whiteboardLightboxPicture } from "./whiteboard-sheet-slot"; // DG-540
import {
  FIT,
  ZOOM_STEP,
  clampPlacement,
  fittedSize,
  maxZoom,
  pinched,
  toggledZoom,
  wheelFactor,
  zoomAbout,
  type Size,
  type ZoomState,
} from "./figure-zoom";
import { schemeAttributes } from "../../themes/app-theme";

function figureOf(route: Route): string | null {
  return route.kind === "doc" ? (route.figure ?? null) : null;
}

/**
 * The figures of a read surface: their ids, the open one and the lightbox. `figures`: which
 * register, every figure (the Web presentation) or pictures only.
 */
export function FigureLightboxProvider({
  children,
  figures = "all",
}: {
  children: ReactNode;
  figures?: Registry["figures"];
}) {
  const outer = useContext(RegistryContext);
  // Inside one that holds as much, it adds nothing; one for every figure inside one for pictures
  // (a product page's, inside the profile page's) holds its own.
  if (outer && (outer.figures === "all" || figures === "pictures"))
    return <>{children}</>;
  return <Lightboxes figures={figures}>{children}</Lightboxes>;
}

function Lightboxes({
  children,
  figures,
}: {
  children: ReactNode;
  figures: Registry["figures"];
}) {
  const [entries, setEntries] = useState<ReadonlyMap<string, Entry>>(
    () => new Map(),
  );
  const register = useCallback((token: string, entry: Entry | null) => {
    setEntries((current) => {
      if (!entry && !current.has(token)) return current;
      const next = new Map(current);
      if (entry) next.set(token, entry);
      else next.delete(token);
      return next;
    });
  }, []);
  const tokens = useMemo(() => [...entries.keys()], [entries]);
  const places = useMemo(() => {
    const all = figurePlaces(tokens.map((t) => entries.get(t)!.registration));
    return new Map(tokens.map((token, at) => [token, all[at]!]));
  }, [entries, tokens]);
  const route = useRoute();
  // A route that cannot carry the figure (a page outside a document) keeps it here.
  const [kept, setKept] = useState<string | null>(null);
  const shown = route.kind === "doc" ? figureOf(route) : kept;
  const show = useCallback(
    (id: string | null) => {
      if (route.kind !== "doc") {
        setKept(id);
        return;
      }
      const next: Route = { ...route };
      if (id) next.figure = id;
      else delete next.figure;
      navigate(next, { replace: true });
    },
    [route],
  );
  const open = useCallback((id: string) => show(id), [show]);
  // A picture that is not registered, open outside the address.
  const [loose, setLoose] = useState<FigureSlide | null>(null);
  const present = useCallback((slide: FigureSlide) => setLoose(slide), []);
  const registry = useMemo<Registry>(
    () => ({ register, places, open, figures, present }),
    [register, places, open, figures, present],
  );
  // The sequence the shown figure opens in, once every figure before it is known.
  const sequence = useMemo(() => {
    if (!shown) return null;
    const flat: {
      id: string;
      sequence: string | null;
      slide: FigureSlide;
      order: readonly number[];
    }[] = [];
    for (const [token, list] of places) {
      const entry = entries.get(token)!;
      if (entry.pending) continue;
      list.forEach((place, k) =>
        flat.push({
          ...place,
          slide: entry.slides[k]!,
          order: entry.registration.order,
        }),
      );
    }
    // In page order: a figure registers when it is read, so a picture read late would otherwise
    // stand last in its sequence (the sort is stable, keeping a chapter's steps in order).
    flat.sort((a, b) => compareOrder(a.order, b.order));
    const at = flat.find((figure) => figure.id === shown);
    if (!at) return null;
    for (const entry of entries.values())
      if (entry.pending && precedes(entry, at.order)) return null;
    const members =
      at.sequence === null
        ? [at]
        : flat.filter((figure) => figure.sequence === at.sequence);
    return {
      key: at.sequence ?? at.id,
      ids: members.map((m) => m.id),
      slides: members.map((m) => m.slide),
      index: members.findIndex((m) => m.id === shown),
    };
  }, [shown, places, entries]);
  return (
    <RegistryContext.Provider value={registry}>
      {children}
      {sequence ? (
        <FigureLightbox
          key={sequence.key}
          slides={sequence.slides}
          start={sequence.index}
          onSelect={(index) => show(sequence.ids[index] ?? null)}
          onClose={() => show(null)}
        />
      ) : loose ? (
        <FigureLightbox
          slides={[loose]}
          start={0}
          onSelect={() => undefined}
          onClose={() => setLoose(null)}
        />
      ) : null}
    </RegistryContext.Provider>
  );
}

/** Whether a figure still being read stands before `target` (its id may yet change). */
function precedes(entry: Entry, target: readonly number[]): boolean {
  const own = entry.registration.order;
  for (let i = 0; i < Math.min(own.length, target.length); i += 1)
    if (own[i] !== target[i]) return own[i]! < target[i]!;
  return own.length < target.length;
}

const LIGHTBOX_DISPLAY_EAGER = true;

/** Where a pointer is, in the zoom frame's own coordinates. */
interface Point {
  readonly x: number;
  readonly y: number;
}

type Gesture =
  | { kind: "pan"; from: Point; origin: ZoomState }
  | { kind: "pinch"; from: Point; distance: number; origin: ZoomState }
  | null;

/** Two taps within this long and this close are a double tap. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 24;
/** A press that moves further than this is a drag, not a tap. */
const TAP_SLOP_PX = 10;
/** The room around a diagram on its card. */
const CARD_PAD_PX = 16;
/** The rounded, lifted frame of a picture and of a diagram's card (owner-approved mock-up). */
const FRAME_LOOK = "rounded-[calc(var(--radius-xl)*1.5)] shadow-2xl";

/** The carousel swipes only when the press is not on a zoomed figure (it pans that instead). */
function carouselDrags(_api: unknown, event: MouseEvent | TouchEvent): boolean {
  const target = event.target;
  return !(
    target instanceof Element && target.closest("[data-zoomed]") !== null
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

/**
 * What the figure in view hands the top bar: its zoom controls, and half the height its picture
 * (with a diagram's card) takes when fitted, so the phone's dots sit right under it.
 */
interface ZoomControls {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  canZoomIn: boolean;
  zoomed: boolean;
  half: number | null;
}
type PublishZoom = (owner: object, controls: ZoomControls | null) => void;
const ZoomPublishContext = createContext<PublishZoom | null>(null);

function inside(element: Element, x: number, y: number): boolean {
  const box = element.getBoundingClientRect();
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

/**
 * Supervisor decision 2026-10-27 (C): the figure opens fitted, and zooms as a photo viewer's
 * does (`figure-zoom.ts`): pinch, a double tap or click (fit and the natural size), the wheel,
 * the bar's + − and fit buttons and the + − 0 keys; dragged to pan when zoomed. Only the figure
 * zooms: the frame takes every touch (`touch-none`) and every wheel, so the page behind never
 * does. Back to the fit when the slide stops being the current one; closing unmounts it.
 *
 * Owner-approved mock-up 2026-11-03: a picture sits in a rounded, lifted frame with its title
 * and caption on a dark fade (`overlay`); a diagram sits on a card with them in a band under it
 * (`card`, `below`). A click beside the picture (`onEmptyClick`) closes the lightbox.
 */
function ZoomFrame({
  natural,
  active,
  card = false,
  overlay,
  below,
  onEmptyClick,
  onHalfWidth,
  children,
}: {
  natural: Size | null;
  active: boolean;
  card?: boolean;
  overlay?: ReactNode;
  below?: ReactNode;
  onEmptyClick?: () => void;
  /** Half the width the fitted picture (with a diagram's card) takes; null until it is known. */
  onHalfWidth?: (half: number | null) => void;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size | null>(null);
  const [state, setState] = useState<ZoomState>(FIT);
  const [band, setBand] = useState<HTMLDivElement | null>(null);
  const [bandHeight, setBandHeight] = useState(0);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () =>
      setBox((current) =>
        current &&
        current.width === element.clientWidth &&
        current.height === element.clientHeight
          ? current
          : { width: element.clientWidth, height: element.clientHeight },
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // The band's own height is kept free under the diagram.
  useLayoutEffect(() => {
    if (!band) {
      setBandHeight(0);
      return;
    }
    const measure = () =>
      setBandHeight((current) =>
        Math.abs(current - band.offsetHeight) < 1 ? current : band.offsetHeight,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(band);
    return () => observer.disconnect();
  }, [band]);
  // The figure left is fitted again in the same render that leaves it, never a moment later
  // (an arrow switches the slide in its own click; an effect would trail it by a task).
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) setState(FIT);
  }
  const pad = card ? CARD_PAD_PX : 0;
  const inset = useMemo(
    () => ({ x: pad, top: pad, bottom: pad + bandHeight }),
    [pad, bandHeight],
  );
  const view = useMemo<Size | null>(
    () =>
      box
        ? {
            width: Math.max(1, box.width - 2 * inset.x),
            height: Math.max(1, box.height - inset.top - inset.bottom),
          }
        : null,
    [box, inset],
  );
  const placed = view ? clampPlacement(state, view, natural) : FIT;
  const zoomed = placed.zoom > 1.01;
  // The listeners below read the latest geometry without being added again.
  const latest = useRef({ placed, view, natural, inset });
  latest.current = { placed, view, natural, inset };
  const local = useCallback(
    (event: { clientX: number; clientY: number }): Point => {
      const rect = frame.current!.getBoundingClientRect();
      const { inset: at } = latest.current;
      return {
        x: event.clientX - rect.left - at.x,
        y: event.clientY - rect.top - at.top,
      };
    },
    [],
  );
  const zoomTo = useCallback((next: number, at?: Point) => {
    const { placed: from, view: room, natural: size } = latest.current;
    if (!room) return;
    const point = at ?? { x: room.width / 2, y: room.height / 2 };
    setState(zoomAbout(from, next, point.x, point.y, room, size));
  }, []);
  const toggle = useCallback(
    (at: Point) => {
      const { placed: from, view: room, natural: size } = latest.current;
      if (room) zoomTo(toggledZoom(from, room, size), at);
    },
    [zoomTo],
  );
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture>(null);
  const press = useRef<{ at: Point; moved: boolean; many: boolean } | null>(
    null,
  );
  const lastTap = useRef<{ at: Point; time: number } | null>(null);
  const touchToggled = useRef(0);
  const begin = () => {
    const { placed: from } = latest.current;
    const points = [...pointers.current.values()];
    if (points.length >= 2) {
      const [a, b] = points as [Point, Point];
      gesture.current = {
        kind: "pinch",
        from: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        origin: from,
      };
    } else if (points.length === 1 && from.zoom > 1.01)
      gesture.current = { kind: "pan", from: points[0]!, origin: from };
    else gesture.current = null;
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const at = local(event);
    pointers.current.set(event.pointerId, at);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A pointer the browser no longer tracks cannot be captured; its moves still arrive.
    }
    press.current =
      pointers.current.size === 1
        ? { at, moved: false, many: false }
        : press.current && { ...press.current, many: true };
    begin();
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const at = local(event);
    pointers.current.set(event.pointerId, at);
    if (
      press.current &&
      Math.hypot(at.x - press.current.at.x, at.y - press.current.at.y) >
        TAP_SLOP_PX
    )
      press.current.moved = true;
    const now = gesture.current;
    const { view: room, natural: size } = latest.current;
    if (!now || !room) return;
    if (now.kind === "pan")
      setState(
        clampPlacement(
          {
            zoom: now.origin.zoom,
            x: now.origin.x + at.x - now.from.x,
            y: now.origin.y + at.y - now.from.y,
          },
          room,
          size,
        ),
      );
    else {
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      setState(
        pinched(
          now.origin,
          Math.hypot(a.x - b.x, a.y - b.y) / now.distance,
          now.from,
          { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          room,
          size,
        ),
      );
    }
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(event.pointerId)) return;
    begin();
    const tap = press.current;
    if (pointers.current.size > 0 || !tap) return;
    press.current = null;
    if (event.pointerType === "mouse" || tap.moved || tap.many) return;
    const at = local(event);
    const before = lastTap.current;
    if (
      before &&
      event.timeStamp - before.time < DOUBLE_TAP_MS &&
      Math.hypot(at.x - before.at.x, at.y - before.at.y) < DOUBLE_TAP_PX
    ) {
      lastTap.current = null;
      touchToggled.current = event.timeStamp;
      toggle(at);
    } else lastTap.current = { at, time: event.timeStamp };
  };
  const onPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    press.current = null;
    begin();
  };
  // React listens to wheels passively; only a listener of our own can keep the page from zooming.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const listener = (event: WheelEvent) => {
      event.preventDefault();
      const { placed: from } = latest.current;
      zoomTo(from.zoom * wheelFactor(event), local(event));
    };
    element.addEventListener("wheel", listener, { passive: false });
    return () => element.removeEventListener("wheel", listener);
  }, [zoomTo, local]);
  // The keys zoom the figure in view only, and leave the browser's own Ctrl and Cmd zoom alone.
  useEffect(() => {
    if (!active) return;
    const listener = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
      const { placed: from } = latest.current;
      if (event.key === "+" || event.key === "=") zoomTo(from.zoom * ZOOM_STEP);
      else if (event.key === "-") zoomTo(from.zoom / ZOOM_STEP);
      else if (event.key === "0") zoomTo(1);
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [active, zoomTo]);
  const fitted = view ? fittedSize(view, natural) : null;
  const known = fitted !== null && natural !== null;
  // The bar's zoom controls act on the figure in view.
  const publish = useContext(ZoomPublishContext);
  const [owner] = useState(() => ({}));
  const canZoomIn = view ? placed.zoom < maxZoom(view, natural) - 0.001 : false;
  const half =
    known && fitted ? (fitted.height + inset.top + inset.bottom) / 2 : null;
  const halfWidth = known && fitted ? fitted.width / 2 + inset.x : null;
  const reportHalfWidth = useRef(onHalfWidth);
  reportHalfWidth.current = onHalfWidth;
  useEffect(() => {
    reportHalfWidth.current?.(halfWidth);
  }, [halfWidth]);
  useEffect(() => {
    if (!publish) return;
    if (!active) {
      publish(owner, null);
      return;
    }
    publish(owner, {
      zoomIn: () => zoomTo(latest.current.placed.zoom * ZOOM_STEP),
      zoomOut: () => zoomTo(latest.current.placed.zoom / ZOOM_STEP),
      fit: () => zoomTo(1),
      canZoomIn,
      zoomed,
      half,
    });
  }, [publish, owner, active, zoomTo, canZoomIn, zoomed, half]);
  useEffect(() => () => publish?.(owner, null), [publish, owner]);
  // Where the fitted picture stands, for the diagram's card and its band.
  const fit =
    known && fitted && view
      ? {
          left: inset.x + (view.width - fitted.width) / 2,
          top: inset.top + (view.height - fitted.height) / 2,
        }
      : null;
  return (
    <div
      ref={frame}
      data-slot="figure-lightbox-zoom"
      data-zoom={placed.zoom.toFixed(3)}
      data-zoomed={zoomed ? "true" : undefined}
      className="relative size-full min-h-0 touch-none select-none overflow-hidden"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onDoubleClick={(event) => {
        // A touch double tap was already toggled on its pointers.
        if (event.timeStamp - touchToggled.current < 500) return;
        toggle(local(event));
      }}
      onClick={(event) => {
        // A click beside the picture (the backdrop around it) closes, as a click outside does.
        if (!onEmptyClick || latest.current.placed.zoom > 1.01) return;
        const parts = frame.current?.querySelectorAll(
          '[data-slot="figure-lightbox-picture"], [data-slot="figure-lightbox-card"]',
        );
        if (
          [...(parts ?? [])].some((part) =>
            inside(part, event.clientX, event.clientY),
          )
        )
          return;
        onEmptyClick();
      }}
    >
      {card && fit && fitted ? (
        <div
          data-slot="figure-lightbox-card"
          className={cn(
            "absolute flex flex-col overflow-hidden border bg-card",
            FRAME_LOOK,
            zoomed && "invisible",
          )}
          style={{
            left: fit.left - pad,
            top: fit.top - pad,
            width: fitted.width + 2 * pad,
          }}
        >
          <div
            className="shrink-0"
            style={{ height: fitted.height + 2 * pad }}
          />
          {below ? <div ref={setBand}>{below}</div> : null}
        </div>
      ) : null}
      <div
        data-slot="figure-lightbox-picture"
        className={cn(
          "flex items-center justify-center",
          fitted ? "absolute" : "size-full",
          zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in",
          known &&
            (card ? "bg-card" : cn("overflow-hidden bg-card", FRAME_LOOK)),
        )}
        style={
          fitted
            ? {
                left: placed.x + inset.x,
                top: placed.y + inset.top,
                width: fitted.width * placed.zoom,
                height: fitted.height * placed.zoom,
              }
            : undefined
        }
      >
        {children}
        {known && !zoomed ? overlay : null}
      </div>
    </div>
  );
}

/**
 * A picture's title, caption and provenance on a dark fade at its foot (light text in both
 * themes). The fade is the overlay and the scrim on top of each other, so the title, the caption
 * and the provenance keep at least 4.5:1 over a white picture.
 */
function PictureShade({ slide }: { slide: FigureSlide }) {
  return (
    <div
      data-slot="figure-lightbox-caption"
      {...schemeAttributes("dark")}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-overlay via-overlay/90 to-transparent px-4 pt-20 pb-3.5 text-start text-foreground before:absolute before:inset-0 before:bg-linear-to-t before:from-scrim before:via-scrim before:to-transparent before:content-[''] sm:px-6 sm:pt-28 sm:pb-5"
    >
      <div className="relative flex flex-col gap-0.5">
        {slide.title ? (
          <Text as="span" className="text-subtitle font-semibold break-words">
            {slide.title}
          </Text>
        ) : null}
        {slide.caption ? (
          <Text
            as="span"
            className="text-caption text-foreground/88 break-words"
          >
            {slide.caption}
          </Text>
        ) : null}
        {slide.provenance ? (
          <Text as="span" className="text-caption text-foreground/80">
            {slide.provenance}
          </Text>
        ) : null}
      </div>
    </div>
  );
}

/** A diagram's title, caption and provenance in the band under it, on its card. */
function DiagramBand({ slide, shown }: { slide: FigureSlide; shown: boolean }) {
  return (
    <div
      data-slot="figure-lightbox-detail"
      aria-hidden="true"
      className={cn(
        "flex flex-col gap-0.5 border-t bg-surface-muted px-4 pt-3 pb-3.5 text-start sm:px-5",
        !shown && "invisible",
      )}
    >
      {slide.title ? (
        <Text as="span" className="text-body font-semibold break-words">
          {slide.title}
        </Text>
      ) : null}
      {slide.caption ? (
        <Text
          as="span"
          className="text-caption text-muted-foreground break-words"
        >
          {slide.caption}
        </Text>
      ) : null}
      {slide.provenance ? (
        <Text as="span" className="text-caption text-muted-foreground">
          {slide.provenance}
        </Text>
      ) : null}
    </div>
  );
}

/** One figure drawn whole inside the dialog: fitted, and zoomed in its `ZoomFrame`. */
function LightboxPicture({
  slide,
  active,
  onEmptyClick,
  onHalfWidth,
}: {
  slide: FigureSlide;
  active: boolean;
  onEmptyClick?: () => void;
  onHalfWidth?: (half: number | null) => void;
}) {
  const target = useRef<HTMLDivElement>(null);
  const picture = slide.picture;
  const state = useFigure(
    picture.kind === "figure" ? picture.request : null,
    target,
  );
  // A picture's own size: an inline illustration's view box, else the image's pixels.
  const [own, setOwn] = useState<Size | null>(null);
  const natural =
    picture.kind === "figure"
      ? state.status === "ready"
        ? { width: state.figure.width, height: state.figure.height }
        : null
      : own;
  const Board = picture.kind === "board" ? whiteboardLightboxPicture() : null;
  const waiting = (
    <div
      aria-hidden="true"
      className="aspect-video max-h-full w-full rounded-md bg-muted/40"
    />
  );
  const words = Boolean(slide.title || slide.caption || slide.provenance);
  return (
    <div ref={target} className="size-full min-h-0">
      <ZoomFrame
        natural={natural}
        active={active}
        card={picture.kind === "figure"}
        overlay={
          picture.kind === "image" && words && active ? (
            <PictureShade slide={slide} />
          ) : undefined
        }
        below={
          picture.kind !== "image" && words ? (
            <DiagramBand slide={slide} shown={active} />
          ) : undefined
        }
        onEmptyClick={onEmptyClick}
        onHalfWidth={onHalfWidth}
      >
        {picture.kind === "board" ? (
          Board ? (
            <Suspense fallback={waiting}>
              <Board
                text={picture.text}
                scope={picture.scope}
                boardId={picture.boardId}
                publicationId={picture.publicationId}
                label={picture.alt}
                onSize={setOwn}
                fallback={
                  <Text as="span" role="note" className="text-caption">
                    {picture.alt}
                  </Text>
                }
              />
            </Suspense>
          ) : (
            waiting
          )
        ) : picture.kind === "image" ? (
          <IllustrationOrImage
            src={picture.src}
            alt={picture.alt}
            slots={picture.slots}
            className="block size-full object-contain"
            onSvg={(svg) => {
              const box = svg?.viewBox.baseVal;
              if (box && box.width > 0 && box.height > 0)
                setOwn({ width: box.width, height: box.height });
            }}
            onImageLoad={() => {
              const img = target.current?.querySelector("img");
              if (img?.naturalWidth && img.naturalHeight)
                setOwn({ width: img.naturalWidth, height: img.naturalHeight });
            }}
          />
        ) : state.status === "ready" ? (
          <img
            src={state.figure.url}
            alt={picture.alt}
            width={state.figure.width}
            height={state.figure.height}
            decoding="async"
            draggable={false}
            className="block size-full object-contain"
          />
        ) : state.status === "waiting" || state.status === "loading" ? (
          waiting
        ) : (
          <Text as="span" role="note" className="text-caption">
            {picture.alt}
          </Text>
        )}
      </ZoomFrame>
    </div>
  );
}

/**
 * A slide of a sequence: the one in view full size, its neighbours peeking at the sides,
 * smaller and dimmed; a click on a neighbour moves to it.
 */
function SequenceSlide({
  index,
  current,
  side,
  ownHalf,
  centreHalf,
  slide,
  onPick,
  onEmptyClick,
  onHalfWidth,
}: {
  index: number;
  current: boolean;
  /** Where it stands from the slide in view: -1 before it, 1 after it, else 0. */
  side: -1 | 0 | 1;
  /** Half the width of its own fitted picture, and of the one in view (null until known). */
  ownHalf: number | null;
  centreHalf: number | null;
  slide: FigureSlide;
  onPick: (index: number) => void;
  onEmptyClick: () => void;
  onHalfWidth: (index: number, half: number | null) => void;
}) {
  // The carousel measures the slide itself, so the shrink, the dim and the shift go on an inner
  // wrapper: a scaled slide would be measured small and the neighbours placed unevenly.
  // A neighbour moves in until its picture stands one gap beside the picture in view, as in the
  // mock-up, whatever the two pictures' shapes: slides stand a slide's width apart (100% of the
  // wrapper and the slide's padding), less both pictures' half widths and the gap.
  const shift =
    side !== 0 && ownHalf !== null && centreHalf !== null
      ? `calc(${-side} * (100% + var(--slide-pad) - ${centreHalf}px - var(--neighbour-gap) - ${NEIGHBOUR_SCALE * ownHalf}px)) 0`
      : undefined;
  const report = useCallback(
    (half: number | null) => onHalfWidth(index, half),
    [onHalfWidth, index],
  );
  return (
    <CarouselItem
      data-current={current ? "true" : undefined}
      className="h-full basis-[72%] ps-1.5 pe-1.5 py-2 [--slide-pad:calc(var(--spacing)*3)] sm:basis-[66%] sm:ps-9 sm:pe-9 sm:py-3 sm:[--slide-pad:calc(var(--spacing)*18)]"
      onClick={current ? undefined : () => onPick(index)}
    >
      <div
        data-slot="figure-lightbox-slide-body"
        style={shift ? { translate: shift } : undefined}
        className={cn(
          "size-full",
          "motion-safe:transition-[scale,filter,translate] motion-safe:duration-normal motion-safe:ease-standard",
          current
            ? "scale-100"
            : "scale-[0.84] cursor-pointer brightness-[0.55] saturate-[0.6] hover:brightness-[0.7] hover:saturate-[0.8]",
        )}
      >
        <LightboxPicture
          slide={slide}
          active={current}
          onEmptyClick={current ? onEmptyClick : undefined}
          onHalfWidth={report}
        />
      </div>
    </CarouselItem>
  );
}

/** A neighbour's size beside the slide in view (its wrapper's `scale-[0.84]`). */
const NEIGHBOUR_SCALE = 0.84;

/**
 * Where slide `k` stands from slide `at` of `count`: -1 or 1 beside it, 0 for itself or one
 * further away. Three or more slides loop, so the last stands before the first; two cannot
 * loop in the carousel, so they stand in their order.
 */
function sideOf(k: number, at: number, count: number): -1 | 0 | 1 {
  let d = k - at;
  if (count >= 3) {
    d = ((d % count) + count) % count;
    if (d > count / 2) d -= count;
  }
  return d === -1 || d === 1 ? d : 0;
}

/** A ghost control of the top bar's zoom group. */
function BarZoomButton({
  label,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <IconButton
      variant="ghost"
      size="icon"
      icon={icon}
      label={label}
      side="bottom"
      disabled={disabled}
      onClick={onClick}
      className="text-foreground/62 hover:bg-foreground/12 hover:text-foreground"
    />
  );
}

/**
 * The app's feedback lightbulb stays usable above every modal (owner requirement 2026-11-01,
 * `src/feedback/feedback-button.tsx`): a copy is drawn over the header button, above every
 * layer. The lightbox's top bar ends before it, so the lightbulb never covers Close or
 * "Open in Atlas". Returns the bar's end padding in pixels (0 without a lightbulb in its way).
 * The bar's centre line moves onto the lightbulb's (`shift`, pixels down), so the two read as
 * one row. The copy follows the header every frame while the header settles (a phone re-lays it
 * after the route opens), so the bar follows the copy every frame too; React only hears a change.
 *
 * The header's own controls right of the lightbulb (the inbox bell, wider with an unread count,
 * and the theme switcher) lie under the modal, so the strip beside the lightbulb is free. Where
 * Close fits there, it stands one gap after the lightbulb (`closeAt`, pixels from the bar's left
 * edge) and the rest of the bar keeps the room before it: on a 390 px phone the reserved strip
 * otherwise left the title no room at all.
 */
function useFeedbackClearance(
  bar: { current: HTMLElement | null },
  closeButton: { current: HTMLElement | null },
): {
  clearance: number;
  shift: number;
  closeAt: number | null;
} {
  const [placement, setPlacement] = useState<{
    clearance: number;
    shift: number;
    closeAt: number | null;
  }>({ clearance: 0, shift: 0, closeAt: null });
  useLayoutEffect(() => {
    let frame = 0;
    const measure = () => {
      const element = bar.current;
      if (element) {
        // Measured from the bar's outer edge and without the shift it already has, so what this
        // sets never changes its own answer.
        const own = element.getBoundingClientRect();
        const applied =
          parseFloat(element.style.translate.split(" ")[1] ?? "") || 0;
        const top = own.top - applied;
        const bottom = own.bottom - applied;
        let clearance = 0;
        let shift = 0;
        // The end of the rightmost lightbulb in the bar's way.
        let after: number | null = null;
        for (const button of document.querySelectorAll(
          "[data-feedback-button]",
        )) {
          const box = button.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          if (box.top >= bottom || box.bottom <= top) continue;
          if (box.right <= own.left || box.left >= own.right) continue;
          clearance = Math.max(
            clearance,
            Math.ceil(own.right - box.left + LIGHTBULB_GAP_PX),
          );
          after = Math.max(after ?? box.right, box.right);
          shift = Math.round(box.top + box.height / 2 - (top + bottom) / 2);
        }
        // Close's width does not depend on where it stands, so placing it never changes this.
        const closeWidth =
          closeButton.current?.getBoundingClientRect().width ?? 0;
        const closeAt =
          after !== null &&
          closeWidth > 0 &&
          own.right - after - LIGHTBULB_GAP_PX >= closeWidth
            ? Math.ceil(after + LIGHTBULB_GAP_PX - own.left)
            : null;
        setPlacement((current) =>
          current.clearance === clearance &&
          current.shift === shift &&
          current.closeAt === closeAt
            ? current
            : { clearance, shift, closeAt },
        );
      }
      frame = window.requestAnimationFrame(measure);
    };
    measure();
    return () => window.cancelAnimationFrame(frame);
  }, [bar, closeButton]);
  return placement;
}
const LIGHTBULB_GAP_PX = 8;

/**
 * The dialog: one figure, or a sequence as a carousel starting at `start` (owner-approved
 * mock-up 2026-11-03, after shadcnblocks "Gallery 107"). Over a dark, blurred backdrop: a
 * transparent top bar (the position, zoom, "Open in Atlas" and Close, light in both themes), the
 * figure in view with its neighbours dimmed at the sides, round arrows beside it and dots under
 * it. A figure on its own has no arrows, dots or neighbours. Arrow keys and a swipe move through
 * a sequence; the focus starts on Close, its ring showing only when the lightbox was opened from
 * the keyboard (`:focus-visible`). The phone hides the position and the arrows (a swipe moves)
 * and puts the dots right under the picture.
 */
export function FigureLightbox({
  slides,
  start,
  onSelect,
  onClose,
}: {
  slides: readonly FigureSlide[];
  start: number;
  onSelect: (index: number) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const count = slides.length;
  const many = count > 1;
  const [index, setIndex] = useState(start);
  const at = useRef(start);
  const [api, setApi] = useState<CarouselApi>();
  const select = useRef(onSelect);
  select.current = onSelect;
  // A move this lightbox asks for itself; the carousel's own `select` then only follows it.
  const steering = useRef(false);
  const go = useCallback(
    (next: number) => {
      const k = ((next % count) + count) % count;
      if (k === at.current) return;
      at.current = k;
      setIndex(k);
      select.current(k);
      steering.current = true;
      try {
        api?.scrollTo(k, prefersReducedMotion());
      } finally {
        steering.current = false;
      }
    },
    [api, count],
  );
  useEffect(() => {
    if (!api) return;
    // A swipe or drag moved the carousel.
    const changed = () => {
      if (steering.current) return;
      const k = api.selectedScrollSnap();
      if (k === at.current) return;
      at.current = k;
      setIndex(k);
      select.current(k);
    };
    api.on("select", changed);
    return () => {
      api.off("select", changed);
    };
  }, [api]);
  const slide = slides[index] ?? slides[0]!;
  const display = useFigureDisplay();
  const eager = useMemo(
    () => ({ ...display, eager: LIGHTBOX_DISPLAY_EAGER }),
    [display],
  );
  const [zoom, setZoom] = useState<{
    owner: object;
    controls: ZoomControls;
  } | null>(null);
  const publish = useCallback<PublishZoom>(
    (owner, controls) =>
      setZoom((current) =>
        controls
          ? { owner, controls }
          : current?.owner === owner
            ? null
            : current,
      ),
    [],
  );
  const controls = zoom?.controls ?? null;
  // The dialog has no trigger, so a modal close would leave focus on the page: it goes back to
  // what opened the lightbox (a picture, an expand control, View all) while that is still there.
  const [opener] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  const close = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const lightbulb = useFeedbackClearance(bar, close);
  // Half the fitted width of every slide's picture: the neighbours stand one gap beside the one
  // in view and the arrows in that gap (owner-approved mock-up).
  const [halves, setHalves] = useState<readonly (number | null)[]>([]);
  const reportHalf = useCallback(
    (k: number, half: number | null) =>
      setHalves((current) => {
        if ((current[k] ?? null) === half) return current;
        const next = [...current];
        next[k] = half;
        return next;
      }),
    [],
  );
  const centreHalf = many ? (halves[index] ?? null) : null;
  const title = slide.title || slide.picture.alt;
  const described = Boolean(slide.caption || slide.provenance);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        data-slot="figure-lightbox"
        {...(described ? {} : { "aria-describedby": undefined })}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          close.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          if (
            !(opener instanceof HTMLElement) ||
            opener === document.body ||
            !opener.isConnected
          )
            return;
          event.preventDefault();
          opener.focus();
        }}
        // The arrow keys move through a sequence wherever the focus is in the lightbox.
        onKeyDownCapture={(event) => {
          if (!many || event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          go(at.current + (event.key === "ArrowRight" ? 1 : -1));
        }}
        className={cn(
          "inset-0 left-0 top-0 grid h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-none bg-transparent p-0 text-foreground shadow-none",
          "print:hidden motion-reduce:animate-none [&>[data-slot=dialog-close]]:hidden",
        )}
      >
        <div
          aria-hidden="true"
          data-slot="figure-lightbox-backdrop"
          className="absolute inset-0 -z-10 bg-overlay/55 backdrop-blur-lg"
          onClick={onClose}
        />
        <div
          ref={bar}
          data-slot="figure-lightbox-bar"
          {...schemeAttributes("dark")}
          style={
            lightbulb.clearance
              ? {
                  paddingInlineEnd: lightbulb.clearance,
                  translate: `0 ${lightbulb.shift}px`,
                }
              : undefined
          }
          className="relative mx-auto mt-2 mb-1 flex min-h-11 w-[min(1240px,calc(100%-24px))] items-center gap-1 py-1 ps-2 text-foreground max-sm:mt-1 max-sm:w-[calc(100%-8px)] max-sm:ps-3"
        >
          <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
            <DialogTitle className="min-w-0 truncate text-body font-semibold text-foreground">
              {title}
            </DialogTitle>
            {described ? (
              <DialogDescription className="sr-only">
                {[slide.caption, slide.provenance].filter(Boolean).join(" ")}
              </DialogDescription>
            ) : null}
            {many ? (
              <Text
                as="span"
                aria-hidden="true"
                className="shrink-0 text-caption whitespace-nowrap tabular-nums text-muted-foreground max-sm:hidden"
              >
                {FIGURE_LIGHTBOX_LABELS.position(index + 1, count)}
              </Text>
            ) : null}
          </div>
          <div
            role="group"
            aria-label={FIGURE_LIGHTBOX_LABELS.zoom}
            className="me-1 flex items-center max-sm:hidden"
          >
            <BarZoomButton
              label={FIGURE_LIGHTBOX_LABELS.zoomOut}
              icon={<ZoomOut aria-hidden="true" />}
              disabled={!controls?.zoomed}
              onClick={() => controls?.zoomOut()}
            />
            <BarZoomButton
              label={FIGURE_LIGHTBOX_LABELS.zoomIn}
              icon={<ZoomIn aria-hidden="true" />}
              disabled={!controls?.canZoomIn}
              onClick={() => controls?.zoomIn()}
            />
            <BarZoomButton
              label={FIGURE_LIGHTBOX_LABELS.fit}
              icon={<Maximize aria-hidden="true" />}
              disabled={!controls?.zoomed}
              onClick={() => controls?.fit()}
            />
          </div>
          {slide.href ? (
            <SurfaceLink
              href={slide.href}
              withoutIcon
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-control px-3 font-semibold whitespace-nowrap text-foreground no-underline hover:bg-foreground/12 hover:text-foreground hover:no-underline max-sm:h-11 max-sm:px-2.5 pointer-coarse:h-11"
            >
              {FIGURE_LIGHTBOX_LABELS.openInAtlas}
              <ArrowRight aria-hidden="true" className="size-3.5" />
            </SurfaceLink>
          ) : null}
          <DialogClose asChild>
            <Button
              ref={close}
              variant="ghost"
              size="icon"
              aria-label={t("close")}
              // Beside the lightbulb where it fits (`useFeedbackClearance`); the same element
              // either way, so the focus that starts on it stays.
              style={
                lightbulb.closeAt !== null
                  ? {
                      position: "absolute",
                      left: lightbulb.closeAt,
                      top: "50%",
                      translate: "0 -50%",
                    }
                  : undefined
              }
              className="text-foreground hover:bg-foreground/12 hover:text-foreground max-sm:size-11 pointer-coarse:size-11 [&_svg]:size-5"
            >
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>
        <div
          className="relative grid min-h-0 grid-rows-[minmax(0,1fr)_auto]"
          style={
            {
              "--picture-half": `${controls?.half ?? 0}px`,
              ...(centreHalf !== null
                ? { "--picture-half-width": `${centreHalf}px` }
                : {}),
            } as CSSProperties
          }
        >
          <div
            data-slot="expand-dialog-view"
            className="relative min-h-0 overflow-hidden [--neighbour-gap:calc(var(--spacing)*3)] sm:[--neighbour-gap:calc(var(--spacing)*18)]"
          >
            <FigureDisplayContext.Provider value={eager}>
              <ZoomPublishContext.Provider value={publish}>
                {many ? (
                  <Carousel
                    opts={{
                      loop: true,
                      align: "center",
                      containScroll: false,
                      startIndex: start,
                      watchDrag: carouselDrags,
                      // A swipe settles at once under reduced motion (Embla: 0 is instant).
                      duration: prefersReducedMotion() ? 0 : EMBLA_DURATION,
                    }}
                    setApi={setApi}
                    aria-label={FIGURE_LIGHTBOX_LABELS.sequence}
                    // The first child is the carousel's viewport: it takes the stage's height.
                    className="size-full [&>div:first-child]:h-full"
                  >
                    <CarouselContent className="ms-0 h-full">
                      {slides.map((item, k) => (
                        <SequenceSlide
                          key={k}
                          index={k}
                          current={k === index}
                          side={sideOf(k, index, count)}
                          ownHalf={halves[k] ?? null}
                          centreHalf={centreHalf}
                          slide={item}
                          onPick={go}
                          onEmptyClick={onClose}
                          onHalfWidth={reportHalf}
                        />
                      ))}
                    </CarouselContent>
                  </Carousel>
                ) : (
                  // As wide as the top bar at most, so a diagram's card lines up with it.
                  <div className="mx-auto h-full w-[min(1240px,calc(100%-24px))] py-2 sm:py-3">
                    <LightboxPicture
                      slide={slide}
                      active
                      onEmptyClick={onClose}
                    />
                  </div>
                )}
              </ZoomPublishContext.Provider>
            </FigureDisplayContext.Provider>
            {many ? (
              <>
                <StepButton
                  label="Previous figure"
                  icon={<ChevronLeft aria-hidden="true" />}
                  className="start-[calc(50%-var(--picture-half-width,33%)-var(--neighbour-gap)/2)] -translate-x-1/2"
                  onClick={() => go(at.current - 1)}
                />
                <StepButton
                  label="Next figure"
                  icon={<ChevronRight aria-hidden="true" />}
                  className="end-[calc(50%-var(--picture-half-width,33%)-var(--neighbour-gap)/2)] translate-x-1/2"
                  onClick={() => go(at.current + 1)}
                />
              </>
            ) : null}
          </div>
          {many ? (
            <div
              role="group"
              aria-label={t("ui.carousel.dots")}
              data-slot="carousel-dots"
              {...schemeAttributes("dark")}
              className="flex items-center justify-center gap-0.5 pt-2.5 pb-4.5 max-sm:absolute max-sm:inset-x-0 max-sm:top-[calc(50%+var(--picture-half)+12px)] max-sm:p-0"
            >
              {slides.map((_, k) => (
                <button
                  key={k}
                  type="button"
                  data-slot="carousel-dot"
                  aria-current={k === index ? "true" : undefined}
                  aria-label={`Go to figure ${k + 1} of ${count}`}
                  onClick={() => go(k)}
                  className="focus-ring flex size-6 items-center justify-center rounded-full before:h-1.5 before:w-1.5 before:rounded-full before:bg-foreground/55 before:content-[''] hover:before:bg-foreground/70 aria-[current=true]:before:w-4 aria-[current=true]:before:bg-foreground motion-safe:before:transition-[width,background-color] motion-safe:before:duration-fast max-sm:size-8"
                />
              ))}
            </div>
          ) : (
            <div aria-hidden="true" className="h-3 sm:h-4" />
          )}
        </div>
        {many ? (
          <p className="sr-only" aria-live="polite">
            {FIGURE_LIGHTBOX_LABELS.announce(index + 1, count, title)}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Embla's own settle duration, kept when motion is allowed. */
const EMBLA_DURATION = 25;

/**
 * Previous or next: a round ghost button in the middle of the gap between the figure in view and
 * its neighbour (not on a phone).
 */
function StepButton({
  label,
  icon,
  className,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  className: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      {...schemeAttributes("dark")}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "absolute top-1/2 z-[2] size-11 -translate-y-1/2 rounded-full border border-foreground/18 bg-background/55 text-foreground backdrop-blur-sm hover:bg-background/80 hover:text-foreground max-sm:hidden [&_svg]:size-5",
        className,
      )}
    >
      {icon}
    </Button>
  );
}

/**
 * DG-163: the paged view of a document: the pages the PDF export produces, drawn on screen as
 * sheets on a desk with a zoom. It is the export's own layout (`layoutPrintDocument`: the
 * print view, the print stylesheet, Paged.js), so the page count and every break, a
 * `::pagebreak` included, are the PDF's; the pages are taken out of the export's hidden
 * surface and shown here, and the surface's styles live until the view goes.
 *
 * The desk is the diagram canvas's (owner decision 2026-10-18): the same dot paper that haloes
 * the sheets and fades out beyond them, the fade wandering around each sheet rather than
 * tracing it (`ground/organic-halo.ts`), the same crop marks in the
 * corners, the same zoom cluster at the bottom right (in, out, fit; faint until hovered), the
 * same pinch and Ctrl+wheel response as the canvas (d3-zoom's curve), and a double-click on a
 * page fits that page to the screen (a contents entry keeps the zoom, GitHub #15). Zoom: fit width, fit page, or 25 % to 200 %, with several
 * pages side by side at a small zoom. The text is laid out again, debounced, whenever it
 * changes.
 *
 * DG-284 (RS-24 §4, "Pages controls"): the cluster also says the zoom as a percentage, offers
 * Fit width beside Fit page (the one chosen is pressed; a fit mode follows the pane's size, a
 * manual zoom keeps its scale), and says which page the desk shows ("Page 3 of 18"). While the
 * pages are laid out again the last valid pages stay, and the cluster says "Updating pages…" in
 * place of the page. The reading place is kept with the Web view's (`reading-anchor.ts`).
 *
 * Owner report 2026-11-02: an open tab's pages are kept (`remembered-pages.ts`, by `remember`),
 * so a tab shown again shows them at once, without laying them out again; when what they are
 * laid out from changed meanwhile, the kept pages show while the new ones are laid out.
 *
 * Owner report 2026-11-03: a picture on the pages opens in the lightbox on a click or on Enter
 * (`pagedPicture`; the pages are static copies, so the desk listens for them and the lightbox
 * of the page around it shows the picture, `usePresentPicture`).
 */
import { StatePanel, cn } from "@elabs-ai/components-ui";
import type { ApprovalSource } from "./document-export/designs/zones";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type WheelEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { CONTENTS_GO_EVENT, HEADING_GAP } from "./document-contents";
import type { DocumentReferences } from "./document-embeds";
import type { AssetSource } from "./document-assets";
import type { PrintLayout } from "./document-export/print-document";
import type { HaloRect } from "../ground/dot-halo";
import { organicAlpha, organicPlan } from "../ground/organic-halo";
import { useDesignOverrides } from "../catalog/design-overrides";
import { DesignEditLayer, type DecorationTextEdit } from "./design-edit-layer";
import { ZOOM_LABELS, clampZoom, steppedZoom } from "./preview-view-store";
import { useReadingAnchor } from "./reading-anchor";
import { useFigureReturnSource } from "./figure-return-source"; // DG-285 A18
import { usePresentPicture, type FigureSlide } from "./figures/figure-lightbox";
import {
  pagedInputsOf,
  rememberedPages,
  samePagedInputs,
  type PagedInputs,
} from "./remembered-pages";
import { schemeAttributes } from "../themes/app-theme";

export const PAGED_VIEW_LABELS = {
  region: "Pages",
  laying: "Laying the pages out…",
  failed: "The pages could not be laid out.",
  updating: "Updating pages…",
  page: (page: number, count: number) => `Page ${page} of ${count}`,
  ...ZOOM_LABELS,
} as const;

export type ZoomMode = "fit-width" | "fit-page" | number;

/** An A4 page at CSS resolution (96 px per inch). */
export const PAGE_WIDTH_PX = (210 / 25.4) * 96;
export const PAGE_HEIGHT_PX = (297 / 25.4) * 96;
const PAGE_GAP = 32;
const DESK_PADDING = 48;
const RELAYOUT_DEBOUNCE_MS = 600;
/** The dot paper, in screen pixels: the canvas's grid as it reads at a usual zoom (about 78 %). */
const DOT_GAP = 12;
const DOT_SIZE = 1.2;
/** One dot tile, as an SVG mask: opaque where the dot is. */
const DOT_TILE = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${DOT_GAP}" height="${DOT_GAP}"><circle cx="${DOT_GAP / 2}" cy="${DOT_GAP / 2}" r="${DOT_SIZE / 2}" fill="black"/></svg>`,
)}`;

/** The zoom factor a mode means for a desk of `width` × `height` CSS pixels. */
export function zoomFactor(
  mode: ZoomMode,
  width: number,
  height: number,
): number {
  if (typeof mode === "number") return clampZoom(mode);
  if (width <= 0) return 1;
  const forWidth = (width - 2 * DESK_PADDING) / PAGE_WIDTH_PX;
  if (mode === "fit-width") return clampZoom(forWidth);
  const forHeight =
    height > 0 ? (height - 2 * DESK_PADDING) / PAGE_HEIGHT_PX : forWidth;
  return clampZoom(Math.min(forWidth, forHeight));
}

export { clampZoom };

/**
 * The page the desk shows (1-based; 0 without pages): the one covering the most of the band
 * from `viewTop` down `viewHeight` px, the first of equals. `pages` are the sheets' boxes in
 * the same coordinates, in order.
 */
export function shownPage(
  pages: readonly { top: number; height: number }[],
  viewTop: number,
  viewHeight: number,
): number {
  let best = 0;
  let most = -1;
  pages.forEach((page, index) => {
    const seen =
      Math.min(page.top + page.height, viewTop + viewHeight) -
      Math.max(page.top, viewTop);
    if (seen > most) {
      most = seen;
      best = index + 1;
    }
  });
  return best;
}

/**
 * The zoom after one wheel event, as d3-zoom (the canvas) reads it: ×2^(−ΔY·0.002), ten
 * times that with Ctrl (a pinch), scaled for line and page deltas.
 */
export function wheelZoom(
  zoom: number,
  event: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">,
): number {
  const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
  const delta = -event.deltaY * unit * (event.ctrlKey ? 10 : 1);
  return clampZoom(zoom * 2 ** delta);
}

export interface PagedViewInput {
  text: string;
  name: string;
  references: DocumentReferences | null;
  images: AssetSource | null;
  ownerName?: string | null;
  publicationNumber?: number | null;
  /** DG-178: the document's text path for the edit layer's decoration edits; null when read-only. */
  edit?: DecorationTextEdit | null;
  /** DG-326: where the document's approval record is read (`PrintDocumentInput.approval`). */
  approval?: ApprovalSource | null;
  /** DG-557: the converted charts of `text` (`PrintDocumentInput.convertedCharts`). */
  convertedCharts?: ReadonlyMap<string, string>;
  /** DG-284: whose reading place the pages keep (`reading-anchor.ts`); absent: none is kept. */
  reading?: {
    documentId: string;
    revisionId: string | null;
    section?: string;
  } | null;
}

/** The pages' boxes in the sheets' screen pixels (the paper is drawn in screen space). */
function pageRects(sheets: HTMLElement): HaloRect[] {
  const origin = sheets.getBoundingClientRect();
  return Array.from(sheets.querySelectorAll<HTMLElement>(".pagedjs_page")).map(
    (page) => {
      const r = page.getBoundingClientRect();
      return {
        x: r.left - origin.left,
        y: r.top - origin.top,
        width: r.width,
        height: r.height,
      };
    },
  );
}

export function PagedView({
  input,
  zoom,
  onZoom,
  className,
  overlay,
  remember,
}: {
  input: PagedViewInput;
  zoom: ZoomMode;
  onZoom: (mode: ZoomMode) => void;
  className?: string;
  /** Drawn inside the scrolling desk, over the sheets (the page's comment entry points). */
  overlay?: ReactNode;
  /** The tab whose pages are kept across a tab switch (its document path); absent: none are. */
  remember?: string | null;
}) {
  const desk = useRef<HTMLDivElement>(null);
  const sheets = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  // The pages this tab showed when it was last shown, adopted instead of laid out again.
  const [adopted] = useState(() =>
    remember ? rememberedPages.recall(remember) : null,
  );
  const [status, setStatus] = useState<"laying" | "ready" | "failed">(
    adopted ? "ready" : "laying",
  );
  const [count, setCount] = useState(adopted?.layout.pages.length ?? 0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Whether the desk has been measured: a kept reading place is brought back at the real zoom.
  const [measured, setMeasured] = useState(false);
  const [page, setPage] = useState(0);
  const layoutRef = useRef<PrintLayout | null>(adopted?.layout ?? null);
  /** What the pages shown were laid out from. */
  const shownInputs = useRef<PagedInputs | null>(adopted?.inputs ?? null);
  // DG-178: the design the pages were laid out in, for the edit layer; a stored design change
  // (its version) lays the pages out again.
  const [design, setDesign] = useState<PrintLayout["design"] | null>(
    adopted?.layout.design ?? null,
  );
  const designVersion = useDesignOverrides().version;
  // A zoom anchored on a point of the desk (the pointer, a double-clicked page) keeps that
  // point in place once the new factor has been applied.
  const anchor = useRef<
    | { kind: "point"; x: number; y: number; px: number; py: number }
    | { kind: "page"; page: HTMLElement }
    | null
  >(null);

  // The desk's size drives the fit modes.
  useLayoutEffect(() => {
    const element = desk.current;
    if (!element) return;
    const measure = () =>
      setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    setMeasured(true);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Kept pages go back on the desk before anything paints (and before the reading place is
  // brought back, below).
  useLayoutEffect(() => {
    if (!adopted) return;
    const pages = pagesOf(adopted.layout);
    const host = sheets.current;
    if (pages && host) host.replaceChildren(pages);
    rememberedPages.show(adopted.layout);
  }, [adopted]);

  // The layout: the export's, debounced on every change of the text or its parts. Pages laid
  // out from the same inputs stay as they are.
  useEffect(() => {
    const inputs = pagedInputsOf(input, designVersion);
    if (layoutRef.current && samePagedInputs(shownInputs.current, inputs)) {
      setStatus("ready");
      return;
    }
    let live = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setStatus("laying");
      void (async () => {
        try {
          const { layoutPrintDocument } =
            await import("./document-export/print-document");
          const layout = await layoutPrintDocument({
            text: input.text,
            name: input.name,
            references: input.references,
            images: input.images,
            ownerName: input.ownerName,
            publicationNumber: input.publicationNumber,
            approval: input.approval ?? null,
            convertedCharts: input.convertedCharts,
            signal: controller.signal,
          });
          if (!live) {
            layout.cleanup();
            return;
          }
          const previous = layoutRef.current;
          layoutRef.current = layout;
          shownInputs.current = inputs;
          const pages = pagesOf(layout);
          const host = sheets.current;
          if (pages && host) {
            host.replaceChildren(pages);
            pages.removeAttribute("inert");
            // Its pages live on the desk now: the empty print surface leaves the document, so a
            // kept layout leaves none behind for an export's print to meet (`cleanup` is safe).
            layout.surface.remove();
          }
          // Kept for the tab (the one it replaces is cleaned up there), else this view's own.
          if (remember) rememberedPages.keep(remember, { layout, inputs });
          if (
            previous &&
            previous !== layout &&
            !rememberedPages.holds(previous)
          )
            previous.cleanup();
          setCount(layout.pages.length);
          setDesign(layout.design);
          setStatus("ready");
        } catch {
          if (live) setStatus("failed");
        }
      })();
    }, RELAYOUT_DEBOUNCE_MS);
    return () => {
      live = false;
      controller.abort();
      clearTimeout(timer);
    };
    // `input` is read for the parts listed; `remember` names the page's own tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    input.text,
    input.name,
    input.references,
    input.images,
    input.ownerName,
    input.publicationNumber,
    input.convertedCharts,
    designVersion,
  ]);

  const factor = zoomFactor(zoom, size.width, size.height);

  // DG-284: the reading place, brought back once the pages are laid out (kept pages: once the
  // desk is measured, so at the zoom they are drawn at), before they paint.
  const announcement = useReadingAnchor(desk, {
    documentId: input.reading?.documentId ?? null,
    revisionId: input.reading?.revisionId ?? null,
    ready: status === "ready" && measured,
    section: input.reading?.section,
  });
  useFigureReturnSource(desk, {
    active: Boolean(input.reading),
    ready: status === "ready" && measured,
  });
  // The view goes: a kept layout stays for its tab (its styles off), any other is taken down.
  // After the reading place's own leaving (above), which reads the pages as they are drawn.
  useLayoutEffect(
    () => () => {
      const layout = layoutRef.current;
      if (layout && !rememberedPages.hide(layout)) layout.cleanup();
    },
    [],
  );

  // DG-284: the page the desk shows, as it scrolls and whenever the pages or the zoom change.
  useLayoutEffect(() => {
    const element = desk.current;
    const host = sheets.current;
    if (!element || !host) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = element.getBoundingClientRect();
      const pages = Array.from(
        host.querySelectorAll<HTMLElement>(".pagedjs_page"),
      ).map((sheet) => {
        const rect = sheet.getBoundingClientRect();
        return { top: rect.top - box.top, height: rect.height };
      });
      setPage(shownPage(pages, 0, box.height));
    };
    measure();
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      element.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [status, count, factor, size]);

  // The paper: a dot grid in screen space (the same dots at every zoom, as a desk is), masked
  // to a halo around the pages. The halo's reach is in screen pixels too, so the fade reads the
  // same at every zoom; its wander is sampled in page units, so it stays attached to the pages.
  useLayoutEffect(() => {
    const host = sheets.current;
    const ground = paper.current;
    if (!host || !ground) return;
    const rects = status === "ready" ? pageRects(host) : [];
    const plan = organicPlan(rects);
    if (!plan) {
      ground.style.visibility = "hidden";
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = plan.height;
    const context = canvas.getContext("2d");
    if (!context) return;
    const image = context.createImageData(plan.width, plan.height);
    const alpha = organicAlpha(rects, plan, 1, (x, y) => [
      x / factor,
      y / factor,
    ]);
    for (let i = 0; i < alpha.length; i++) image.data[i * 4 + 3] = alpha[i]!;
    context.putImageData(image, 0, 0);
    // The dots are an SVG circle pattern (a sub-pixel CSS gradient dot is not drawn reliably,
    // an SVG circle is anti-aliased as the canvas's are) cut by the halo: the paper is the ink
    // colour, masked by the dot pattern and the halo together.
    ground.style.backgroundColor = "var(--dot-ground-ink)";
    ground.style.maskImage = `url(${canvas.toDataURL()}), url("${DOT_TILE}")`;
    ground.style.maskRepeat = "no-repeat, repeat";
    ground.style.maskPosition = `${plan.x}px ${plan.y}px, 0 0`;
    ground.style.maskSize = `${plan.width * plan.unit}px ${plan.height * plan.unit}px, ${DOT_GAP}px ${DOT_GAP}px`;
    ground.style.maskComposite = "intersect";
    // The paper covers exactly the sheets' box, so it never adds scroll room of its own.
    const box = host.getBoundingClientRect();
    ground.style.width = `${box.width}px`;
    ground.style.height = `${box.height}px`;
    ground.style.visibility = "visible";
  }, [status, count, factor, size]);

  // Once a new factor has drawn, the anchored point or page is brought back into place.
  useLayoutEffect(() => {
    const element = desk.current;
    const pending = anchor.current;
    if (!element || !pending) return;
    anchor.current = null;
    if (pending.kind === "page") {
      centerIn(element, pending.page);
      return;
    }
    element.scrollLeft = pending.px * factor - pending.x;
    element.scrollTop = pending.py * factor - pending.y;
  }, [factor]);

  const zoomAt = useCallback(
    (next: number, clientX: number, clientY: number) => {
      const element = desk.current;
      if (element) {
        const rect = element.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        anchor.current = {
          kind: "point",
          x,
          y,
          px: (element.scrollLeft + x) / factor,
          py: (element.scrollTop + y) / factor,
        };
      }
      onZoom(next);
    },
    [factor, onZoom],
  );
  const onWheel = (event: globalThis.WheelEvent) => {
    // A pinch arrives as a wheel with Ctrl; ⌘+wheel zooms too. A plain wheel scrolls.
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const next = wheelZoom(factor, {
      deltaY: event.deltaY,
      deltaMode: event.deltaMode,
      ctrlKey: true,
    });
    if (next !== factor) zoomAt(next, event.clientX, event.clientY);
  };
  const wheel = useRef(onWheel);
  useLayoutEffect(() => {
    wheel.current = onWheel;
  });
  // Owner report 2026-10-18: React listens to wheels passively, so its `onWheel` cannot stop the
  // browser zooming the whole page on a pinch; a listener of our own, not passive, can.
  useEffect(() => {
    const element = desk.current;
    if (!element) return;
    const listener = (event: globalThis.WheelEvent) => wheel.current(event);
    element.addEventListener("wheel", listener, { passive: false });
    return () => element.removeEventListener("wheel", listener);
  }, []);
  /** Fits `page` to the screen: the fit page zoom, the page in the middle of the desk. */
  const fitPage = (page: HTMLElement) => {
    // Already at the fit page factor: it does not change, so centre now.
    if (factor === zoomFactor("fit-page", size.width, size.height)) {
      anchor.current = null;
      if (desk.current) centerIn(desk.current, page);
      if (zoom !== "fit-page") onZoom("fit-page");
      return;
    }
    anchor.current = { kind: "page", page };
    onZoom("fit-page");
  };
  const onDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    const page = (event.target as HTMLElement).closest<HTMLElement>(
      ".pagedjs_page",
    );
    if (!page) return;
    event.preventDefault();
    fitPage(page);
  };
  // DG-184: a chapter chosen in the contents panel is shown on its page. GitHub #15: at the zoom
  // the reader chose (it once fitted the page to the screen, which threw that zoom away); only a
  // double-click on a page fits it.
  useEffect(() => {
    const element = desk.current;
    if (!element) return;
    const listener = (event: Event) => {
      const heading = event.target as HTMLElement;
      if (!heading.closest(".pagedjs_page")) return;
      event.preventDefault();
      bringToTop(element, heading);
    };
    element.addEventListener(CONTENTS_GO_EVENT, listener);
    return () => element.removeEventListener(CONTENTS_GO_EVENT, listener);
  }, []);
  // Owner report 2026-10-21: a contents entry on the contents page went to Home, because the
  // app's own address took its `#id`; a link to a place in the document goes to that place
  // instead, as a chapter chosen in the contents panel does (GitHub #15: at the same zoom).
  useEffect(() => {
    const element = desk.current;
    if (!element) return;
    const listener = (event: globalThis.MouseEvent) => {
      const link = inDocumentLink(event.target);
      if (!link) return;
      event.preventDefault();
      if (link.place) bringToTop(element, link.place);
    };
    element.addEventListener("click", listener);
    return () => element.removeEventListener("click", listener);
  }, []);
  const step = (direction: 1 | -1) => {
    const element = desk.current;
    const next = steppedZoom(factor, direction);
    if (element) {
      const rect = element.getBoundingClientRect();
      zoomAt(next, rect.left + rect.width / 2, rect.top + rect.height / 2);
    } else onZoom(next);
  };
  // Owner report 2026-11-03: a picture on the pages opens in the lightbox; each takes the focus,
  // which comes back to it when the lightbox closes.
  const present = usePresentPicture();
  const presentRef = useRef(present);
  useLayoutEffect(() => {
    presentRef.current = present;
  });
  useEffect(() => {
    const host = sheets.current;
    if (!host || status !== "ready" || !present) return;
    for (const picture of pagedPictures(host))
      if (!picture.hasAttribute("tabindex")) picture.tabIndex = 0;
  }, [status, count, present]);
  useEffect(() => {
    const element = desk.current;
    if (!element) return;
    const open = (event: Event, target: EventTarget | null) => {
      const show = presentRef.current;
      const found = show ? pagedPicture(target) : null;
      if (!show || !found) return;
      event.preventDefault();
      found.element.focus({ preventScroll: true });
      show(found.slide);
    };
    const onClick = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      open(event, event.target);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Enter") return;
      const target = event.target as Element | null;
      if (target && pagedPictures(element).includes(target as HTMLElement))
        open(event, target);
    };
    element.addEventListener("click", onClick);
    element.addEventListener("keydown", onKey);
    return () => {
      element.removeEventListener("click", onClick);
      element.removeEventListener("keydown", onKey);
    };
  }, []);
  const t = PAGED_VIEW_LABELS;
  return (
    <section
      aria-label={t.region}
      data-slot="paged-view"
      data-status={status}
      data-pages={count}
      data-zoom={factor}
      className={cn("relative flex h-full min-h-0 w-full flex-col", className)}
    >
      {/* The sheet's crop marks, as the canvas draws them. */}
      <div
        aria-hidden="true"
        data-slot="paged-view-marks"
        className="hairline-corners pointer-events-none absolute inset-3 z-[3]"
      />
      {/* `isolate`: Paged.js lifts each page's content area to z-index 1; contained here, the
          pages scroll under the toolbar's fade instead of painting over it. */}
      <div
        ref={desk}
        data-slot="paged-view-desk"
        className="relative isolate min-h-0 flex-1 overflow-auto overscroll-contain bg-background"
        onDoubleClick={onDoubleClick}
      >
        {status === "failed" ? (
          <StatePanel kind="error" title={t.failed} />
        ) : null}
        {status === "laying" && count === 0 ? (
          <StatePanel kind="loading" title={t.laying} />
        ) : null}
        <div
          ref={paper}
          aria-hidden="true"
          data-slot="paged-view-paper"
          className="pointer-events-none absolute left-0 top-0"
          style={{
            visibility: "hidden",
            ["--dot-ground-ink" as string]:
              "color-mix(in oklab, var(--foreground) 40%, transparent)",
          }}
        />
        <div
          ref={sheets}
          data-slot="paged-view-sheets"
          {...schemeAttributes("light")}
          className={cn(
            "paged-view-sheets relative",
            status === "laying" && count > 0 && "opacity-60",
          )}
          style={{
            // `zoom` scales the layout as well as the paint, so the desk scrolls the real size.
            zoom: factor,
            padding: `${DESK_PADDING / factor}px`,
            gap: `${PAGE_GAP / factor}px`,
          }}
        />
        {overlay}
      </div>
      <DesignEditLayer
        sheets={sheets}
        design={design}
        ready={status === "ready"}
        edit={input.edit ?? null}
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {/* The zoom cluster, shaped as the canvas's (`ZoomControls`). DG-284 (supervisor decision
          2026-11-01, Q1): always fully shown, unlike the canvas's faint one: its zoom level and
          page number are reading information, and text at 30% fails contrast. */}
      <div
        data-slot="paged-view-zoom"
        className="absolute bottom-4 right-4 z-[4] flex divide-x overflow-hidden rounded-lg bg-surface-elevated shadow-ring-sm"
      >
        <ZoomButton label={t.zoomIn} onClick={() => step(1)} data-zoom="in">
          <path d="M12 5v14M5 12h14" />
        </ZoomButton>
        <ZoomButton label={t.zoomOut} onClick={() => step(-1)} data-zoom="out">
          <path d="M5 12h14" />
        </ZoomButton>
        <span
          data-slot="paged-view-zoom-level"
          className="flex h-8 min-w-14 items-center justify-center px-2 text-meta tabular-nums text-muted-foreground"
        >
          {`${Math.round(factor * 100)} %`}
        </span>
        <ZoomButton
          label={t.fit}
          onClick={() => onZoom("fit-page")}
          pressed={zoom === "fit-page"}
          data-zoom="fit-page"
        >
          <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M16 21h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
        </ZoomButton>
        <ZoomButton
          label={t.fitWidth}
          onClick={() => onZoom("fit-width")}
          pressed={zoom === "fit-width"}
          data-zoom="fit-width"
        >
          <path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" />
        </ZoomButton>
        {count > 0 ? (
          <span
            data-slot="paged-view-page"
            className="flex h-8 items-center whitespace-nowrap px-3 text-meta tabular-nums text-muted-foreground"
          >
            {status === "laying" ? (
              <span role="status">{t.updating}</span>
            ) : (
              t.page(Math.max(1, page), count)
            )}
          </span>
        ) : null}
      </div>
    </section>
  );
}

function ZoomButton({
  label,
  onClick,
  pressed,
  children,
  ...rest
}: {
  label: string;
  onClick: () => void;
  /** A fit mode's button: whether that mode is the one in use. */
  pressed?: boolean;
  children: React.ReactNode;
  "data-zoom": string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className="flex size-8 items-center justify-center text-foreground transition-colors duration-fast hover:bg-surface-muted focus-ring-inset aria-pressed:bg-surface-muted [&_svg]:size-4"
      {...rest}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {children}
      </svg>
    </button>
  );
}

/** The node holding a layout's pages (`document-print-pages`), wherever it is now. */
function pagesOf(layout: PrintLayout): HTMLElement | null {
  return (
    layout.pages[0]?.closest<HTMLElement>(
      '[data-slot="document-print-pages"]',
    ) ??
    layout.surface.querySelector<HTMLElement>(
      '[data-slot="document-print-pages"]',
    )
  );
}

const PICTURE = "[data-picture-src]";

/** The pictures on the pages: each framed picture, and each picture drawn without a frame. */
export function pagedPictures(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(PICTURE)).filter(
    (picture) => !picture.parentElement?.closest(PICTURE),
  );
}

/**
 * The picture on the pages a click or Enter at `target` opens, and how the lightbox shows it;
 * null outside one, or inside a link (the link is followed).
 */
export function pagedPicture(
  target: EventTarget | null,
): { element: HTMLElement; slide: FigureSlide } | null {
  const node = target as Node | null;
  const at = node?.nodeType === 3 ? node.parentElement : (node as Element);
  if (!at?.closest?.('[data-slot="paged-view-sheets"]')) return null;
  if (at.closest("a[href]")) return null;
  // The outermost mark is the picture (a framed one may hold a marked image).
  let element = at.closest<HTMLElement>(PICTURE);
  if (!element) return null;
  for (
    let outer = element.parentElement?.closest<HTMLElement>(PICTURE);
    outer;
    outer = outer.parentElement?.closest<HTMLElement>(PICTURE)
  )
    element = outer;
  const src = element.getAttribute("data-picture-src") ?? "";
  if (!src) return null;
  // The picture is an <img>, or a contract SVG drawn inline (its title is the alternative text).
  const alt =
    element.querySelector("img")?.getAttribute("alt") ??
    element.querySelector("svg title")?.textContent ??
    "";
  const title =
    element.querySelector('[data-slot="reference-title"]')?.textContent ??
    undefined;
  const caption =
    element.querySelector('[data-slot="reference-footer"]')?.textContent ??
    undefined;
  return {
    element,
    slide: {
      ...(title ? { title } : {}),
      ...(caption ? { caption } : {}),
      picture: { kind: "image", src, alt },
    },
  };
}

/**
 * A link to a place in the document (a contents entry, an in-text `#id` link): null when
 * `target` is not inside one, else the place it names on the pages and the page that holds it
 * (both null when no page does). Only the pages are searched, so an id elsewhere in the app is
 * never the place.
 */
export function inDocumentLink(
  target: EventTarget | null,
): { page: HTMLElement | null; place: HTMLElement | null } | null {
  const node = target as Node | null;
  const element = node?.nodeType === 3 ? node.parentElement : (node as Element);
  const link = element?.closest?.<HTMLAnchorElement>('a[href^="#"]');
  if (!link) return null;
  let id: string;
  try {
    id = decodeURIComponent((link.getAttribute("href") ?? "").slice(1));
  } catch {
    return { page: null, place: null };
  }
  const sheets = link.closest('[data-slot="paged-view-sheets"]');
  const found = Array.from(
    sheets?.querySelectorAll<HTMLElement>("[id]") ?? [],
  ).find((element) => element.id === id);
  const page = found?.closest<HTMLElement>(".pagedjs_page") ?? null;
  return { page, place: page ? (found ?? null) : null };
}

/**
 * GitHub #15: scrolls `desk` alone so `place` (a heading) sits `HEADING_GAP` below its top, at
 * the zoom shown, as the contents panel brings a heading up elsewhere. Sideways only when its
 * page is not wholly in view: the page centred, or its left edge when it is wider than the desk.
 */
export function bringToTop(desk: HTMLElement, place: HTMLElement) {
  const box = desk.getBoundingClientRect();
  const rect = place.getBoundingClientRect();
  const sheet = (
    place.closest<HTMLElement>(".pagedjs_page") ?? place
  ).getBoundingClientRect();
  let left = desk.scrollLeft;
  if (sheet.left < box.left || sheet.right > box.right)
    left +=
      sheet.width > box.width
        ? sheet.left - box.left
        : sheet.left + sheet.width / 2 - (box.left + box.width / 2);
  desk.scrollTo({
    left,
    top: desk.scrollTop + rect.top - (box.top + HEADING_GAP),
  });
}

/**
 * Scrolls `desk` alone so `element` sits in its middle (as far as the desk can scroll).
 * `scrollIntoView` would scroll every box around the desk too.
 */
function centerIn(desk: HTMLElement, element: HTMLElement) {
  const box = desk.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  desk.scrollTo({
    left:
      desk.scrollLeft + rect.left + rect.width / 2 - (box.left + box.width / 2),
    top:
      desk.scrollTop + rect.top + rect.height / 2 - (box.top + box.height / 2),
  });
}

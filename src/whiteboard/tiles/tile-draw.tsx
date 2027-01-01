/**
 * DG-537: a diagram and a chart as one flat picture for a board's tile, drawn off the screen and
 * loaded with the first tile that needs it.
 *
 * A picture, not a mounted canvas or chart: the board keeps its stacking order (SVG order), a pan
 * moves a bitmap, nothing inside can take focus or the pointer, and no browser has to transform
 * HTML inside a `<foreignObject>` of the board. The drawing is the app's own: a diagram through
 * `drawFigure` (as a document embeds it), a chart through `ChartSheet` with `paper`, taken whole.
 *
 * A chart's plot has a fixed height and its labels a fixed size, so the width it is laid out at
 * decides both its shape and how large the labels are in the tile. It is laid out at the width that
 * gives it the tile's shape, in the sheet's narrow layout where that shows the labels larger.
 *
 * One drawing at a time, each after the browser was idle, so typing and dragging go on while a
 * board fills. No drawing starts on a hidden page. A chart hidden in the middle of its drawing goes
 * on when the page is looked at again; a diagram's layout has a limit on the clock, so one that
 * failed while hidden is drawn anew then (`tile-still.ts`). The picture becomes a PNG of at most
 * `LONG_SIDE` pixels; where the browser refuses to read that canvas back, the SVG itself is kept.
 */
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { pictureOfCanvas, svgBlob, type Picture } from "../../io/export";
import { ChartSheet, type SheetWidth } from "../../chart/chart-sheet";
import {
  chartOf,
  preloadDrawing,
  unloadedNote,
  type LoadedChart,
} from "../../managed/figures/chart-figure-sheet";
import {
  createSerialQueue,
  FigureDrawError,
  type FigureSource,
} from "../../managed/figures/figure-renderer";
import {
  drawFigure,
  figureInputs,
} from "../../managed/figures/offscreen-figure";
import { appThemes, themeName } from "../../themes/app-theme";
import type { TileDrawing } from "./tile-content";
import type { TileTheme } from "./tile-loader";
import { fitWidth } from "./tile-model";
import {
  drawnSeen,
  inFrames,
  nextFrame,
  orAbort,
  standsStill,
} from "./tile-still";

type Chart = NonNullable<LoadedChart["chart"]>;

/** The narrowest each layout of the sheet is drawn. */
const LEAST_WIDTH = { phone: 300, column: 480, full: 720 } as const;
/** The sheet's own border, and the margin `pictureOfCanvas` puts around a crop. */
const SHEET_BORDER = 1;
const CROP_MARGIN = 32;
const CHART_WAIT_MS = 15_000;
const LONG_SIDE = 1_600;
const IDLE_WAIT_MS = 500;

const queue = createSerialQueue();

const idle = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === "function")
      requestIdleCallback(() => resolve(), { timeout: IDLE_WAIT_MS });
    else globalThis.setTimeout(resolve, 16);
  });

/** Draws when it is this drawing's turn, the page is shown and the browser has a moment. */
const inTurn = (
  signal: AbortSignal,
  draw: () => Promise<Picture>,
): Promise<Blob> =>
  queue.run(() => {
    const work = async () => {
      await idle();
      await nextFrame(signal);
      return flat(await draw());
    };
    return orAbort(work(), signal);
  }, signal);

async function flat(picture: Picture): Promise<Blob> {
  try {
    const image = new Image();
    // A data URL, as `pngBlob` draws: a blob URL's `<foreignObject>` makes the canvas unreadable.
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture.svg)}`;
    await image.decode();
    const scale = Math.min(
      3,
      LONG_SIDE / Math.max(picture.width, picture.height, 1),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const context = canvas.getContext("2d");
    context?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (context && blob) return blob;
  } catch {
    // The picture stays a vector.
  }
  return svgBlob(picture);
}

async function diagram(
  source: FigureSource,
  theme: TileTheme,
  signal: AbortSignal,
): Promise<Blob | null> {
  const request = {
    // The source is already read: the address is only part of the request's type.
    part: { documentId: "", revisionId: "", publicationId: null },
    lens: "technical",
    theme,
    look: { background: false, dots: false, titleCard: false, legend: false },
    ground: false,
    fit: "region",
  } as const;
  try {
    figureInputs(source, request);
  } catch (error) {
    // Nothing in it can be drawn, now or on a second try.
    if (error instanceof FigureDrawError) return null;
    throw error;
  }
  return inTurn(signal, () =>
    drawnSeen(() => drawFigure(source, request, signal), signal),
  );
}

/** The layouts that show all of `chart`: the phone's leaves out parts its author hid there. */
function layoutsOf(chart: Chart): SheetWidth[] {
  return chart.parts.some((part) => "phone" in part && part.phone === "hide")
    ? ["column", "full"]
    : ["phone", "column", "full"];
}

async function chart(
  source: string | Chart,
  theme: TileTheme,
  signal: AbortSignal,
  aspect: number,
): Promise<Blob | { readonly note: string } | null> {
  // DG-593: a chart that reads a table comes resolved, with its rows.
  const read = typeof source === "string" ? chartOf(source) : source;
  if (!read) {
    const note = unloadedNote(source as string);
    return note ? { note } : null;
  }
  await preloadDrawing(read);
  return inTurn(signal, () => drawChart(read, theme, signal, aspect));
}

async function drawChart(
  chart: Chart,
  theme: TileTheme,
  signal: AbortSignal,
  aspect: number,
): Promise<Picture> {
  const host = document.createElement("div");
  host.dataset.slot = "tile-stage";
  host.dataset.colorScheme = theme;
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  Object.assign(host.style, {
    position: "fixed",
    left: "-20000px",
    top: "0",
    pointerEvents: "none",
  });
  document.body.append(host);
  const root = createRoot(host);
  let pass = 0;
  // On the host, so that the copy `pictureOfCanvas` lays out beside the sheet has the same width.
  const wide = (width: number) =>
    host.style.setProperty("--tile-sheet", `${width}px`);
  /** The sheet in one layout, newly drawn at `width`. */
  const sheetAt = async (layout: SheetWidth, width: number) => {
    await nextFrame(signal);
    pass += 1;
    wide(width);
    root.render(
      <ThemeProvider
        themes={appThemes}
        defaultTheme={themeName(theme)}
        storageKey={null}
        attributeTarget={host}
      >
        {/* The frame `pictureOfCanvas` reads: a canvas with one node, the sheet. */}
        <div className="react-flow text-foreground">
          <div className="react-flow__renderer">
            <div
              className="react-flow__viewport"
              style={{ transform: "translate(0px, 0px) scale(1)" }}
            >
              <div
                key={pass}
                data-pass={pass}
                className="react-flow__node"
                style={{ width: "var(--tile-sheet)" }}
              >
                {/* A layout's own largest width is for a page; here the tile's shape decides. No
                    sheet behind it either: the chart stands on the board, and what the chart
                    paints in its sheet's colour (a hollow dot, a label's ground) takes the board's. */}
                <ChartSheet
                  chart={chart}
                  width={layout}
                  paper
                  className="max-w-none! bg-transparent! [--card:var(--canvas)]"
                />
              </div>
            </div>
          </div>
        </div>
      </ThemeProvider>,
    );
    return drawnSheet(host, pass, signal);
  };
  try {
    let best: { layout: SheetWidth; width: number } | null = null;
    for (const layout of layoutsOf(chart)) {
      const sheet = await sheetAt(layout, LEAST_WIDTH[layout]);
      const width = fitWidth(
        (at) => {
          wide(at);
          return sheet.offsetHeight;
        },
        aspect,
        LEAST_WIDTH[layout],
      );
      // The narrower sheet is scaled down less, so its labels are larger.
      if (!best || width < best.width) best = { layout, width };
    }
    const { layout, width } = best!;
    const sheet = await sheetAt(layout, width);
    await document.fonts?.ready;
    await standsStill(sheet, signal);
    signal.throwIfAborted();
    const inset = CROP_MARGIN + SHEET_BORDER;
    return await pictureOfCanvas(undefined, {
      canvas: host,
      transparent: true,
      crop: {
        x: inset,
        y: inset,
        width: sheet.offsetWidth - 2 * inset,
        height: sheet.offsetHeight - 2 * inset,
      },
    });
  } finally {
    root.unmount();
    host.remove();
  }
}

/** The sheet of one pass once no part of it is still loading and its boxes were reported. */
async function drawnSheet(
  host: HTMLElement,
  pass: number,
  signal: AbortSignal,
): Promise<HTMLElement> {
  const sheet = await inFrames(
    () => {
      const drawn = host.querySelector(`[data-pass="${pass}"]`);
      return drawn?.querySelector('[data-part$="-loading"]')
        ? null
        : (drawn?.querySelector<HTMLElement>('[data-part="chart-sheet"]') ??
            null);
    },
    CHART_WAIT_MS,
    signal,
  );
  if (!sheet) throw new FigureDrawError("The chart could not be drawn.");
  // A frame reports the boxes after its callbacks, and the next one shows what came of it.
  await nextFrame(signal);
  await nextFrame(signal);
  return sheet;
}

export const tileDrawing: TileDrawing = { diagram, chart };

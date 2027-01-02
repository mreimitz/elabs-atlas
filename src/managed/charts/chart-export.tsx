/**
 * DG-560: a chart as a file. The chart sheet is drawn once more off screen, for paper, at the
 * width and in the theme the person chose, and becomes a picture (PNG, SVG, Copy as PNG) or one
 * printed page of the chart's own size (PDF, where its words stay words). Loaded when an export
 * starts; the menu is `chart-export-menu.tsx`.
 *
 * The render service is not used for these files: an installation may run without one, and what
 * is drawn here is already on the person's screen. The picture an assistant asks for has no screen:
 * the service draws it from `chart-picture-route.tsx`, through the same `mountChart`.
 */
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { CHART_PARTS } from "../../chart/chart-parts";
import { ChartSheet } from "../../chart/chart-sheet";
import { chartFailure, downloadNote } from "../../chart/chart-unloaded";
import {
  SHEET_WIDTHS,
  type SheetWidth,
} from "../../chart/chart-sheet-model.mjs";
import { pictureOfStage, type Picture } from "../../io/element-picture";
import { readChart, type Chart } from "../../spec/chart-source.mjs";
import {
  appThemes,
  themeName,
  type ColourScheme,
} from "../../themes/app-theme";
import { onePrint, openPrintDialog } from "../document-export/print-dialog";
import {
  domQuiet,
  imagesSettled,
  within,
} from "../document-export/print-settle";
import { CHART_LABELS } from "./labels";

/** What the person chose in the menu. */
export interface ChartLook {
  readonly width: SheetWidth;
  readonly theme: ColourScheme;
}

/** The longest a chart may take to be drawn, ms. */
const DRAW_CAP = 20_000;
/** The longest wait for the drawing to come to rest once everything is there, ms. */
const REST_CAP = 3_000;

const HOST = "chart-export-stage";

/** The chart of a saved text; a text that cannot be drawn says why. */
export function chartToExport(text: string): Chart {
  const { chart, diagnostics } = readChart(text);
  if (!chart)
    throw new Error(
      downloadNote(diagnostics) ??
        chartFailure(diagnostics) ??
        CHART_LABELS.invalid,
    );
  return chart;
}

const isDrawn = (host: Element) =>
  host.querySelector('[data-part="chart-sheet"]') !== null &&
  host.querySelector('[data-part$="-loading"]') === null;

/** Resolves once the sheet and every lazily loaded part of it stand in `host`. */
function drawn(host: Element): Promise<void> {
  return new Promise((resolve) => {
    const observer = new MutationObserver(check);
    function check() {
      if (!isDrawn(host)) return;
      observer.disconnect();
      resolve();
    }
    observer.observe(host, { subtree: true, childList: true });
    check();
  });
}

interface DrawnChart {
  readonly host: HTMLElement;
  /** The drawing on its background, without the host that keeps it off screen. */
  readonly drawing: HTMLElement;
  readonly width: number;
  readonly height: number;
}

/**
 * Draws the chart in `host` at the look's width. `ready` resolves once everything of it stands
 * still, and rejects when it cannot be drawn; `unmount` takes it away again.
 */
export function mountChart(
  host: HTMLElement,
  chart: Chart,
  look: ChartLook,
): { readonly ready: Promise<DrawnChart>; unmount(): void } {
  const width = SHEET_WIDTHS[look.width];
  host.dataset.colorScheme = look.theme;
  host.style.width = `${width}px`;
  let fail: (error: unknown) => void = () => {};
  const broken = new Promise<never>((_, reject) => {
    fail = reject;
  });
  // A failure after the last wait below has nobody left to tell.
  broken.catch(() => {});
  const root = createRoot(host, { onUncaughtError: (error) => fail(error) });
  root.render(
    <ThemeProvider
      themes={appThemes}
      defaultTheme={themeName(look.theme)}
      storageKey={null}
      attributeTarget={host}
    >
      <div data-part="chart-export" className="bg-card text-foreground">
        <ChartSheet chart={chart} width={look.width} paper />
      </div>
    </ThemeProvider>,
  );
  async function settle(): Promise<DrawnChart> {
    if (!(await within(Promise.race([drawn(host), broken]), DRAW_CAP)))
      throw new Error(CHART_LABELS.drawTimeout);
    const drawing = host.querySelector<HTMLElement>(
      '[data-part="chart-export"]',
    )!;
    // A file has no frame of its own: the page or slide it goes on gives it one. The line keeps
    // its room, so the chart is laid out exactly as on the page.
    Object.assign(
      drawing.querySelector<HTMLElement>('[data-part="chart-sheet"]')!.style,
      { borderColor: "transparent", borderRadius: "0" },
    );
    await within(
      Promise.race([
        Promise.all([
          document.fonts?.ready,
          imagesSettled(host),
          domQuiet(host),
        ]),
        broken,
      ]),
      REST_CAP,
    );
    return {
      host,
      drawing,
      width,
      height: Math.ceil(drawing.getBoundingClientRect().height),
    };
  }
  return { ready: settle(), unmount: () => root.unmount() };
}

/** Draws the chart off screen, hands it to `work`, and takes it away again. */
async function withDrawnChart<T>(
  chart: Chart,
  look: ChartLook,
  work: (drawn: DrawnChart) => Promise<T>,
): Promise<T> {
  const width = SHEET_WIDTHS[look.width];
  const host = document.createElement("div");
  host.dataset.slot = HOST;
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  Object.assign(host.style, {
    position: "fixed",
    left: `-${width * 4}px`,
    top: "0",
    pointerEvents: "none",
  });
  document.body.append(host);
  const mounted = mountChart(host, chart, look);
  try {
    return await work(await mounted.ready);
  } finally {
    mounted.unmount();
    host.remove();
  }
}

/** The chart as a standalone picture, the source of the PNG, the SVG and the copied picture. */
export function chartPicture(chart: Chart, look: ChartLook): Promise<Picture> {
  return withDrawnChart(chart, look, ({ drawing, width, height }) =>
    pictureOfStage(chart.title, () => {
      const stage = drawing.cloneNode(true) as HTMLElement;
      // What a comment on a bar needs (DG-557) is nothing the picture shows.
      for (const parts of stage.querySelectorAll(`[${CHART_PARTS}]`))
        parts.removeAttribute(CHART_PARTS);
      Object.assign(stage.style, {
        width: `${width}px`,
        height: `${height}px`,
      });
      return { stage, beside: drawing, width, height };
    }),
  );
}

/**
 * While the dialog is open the chart alone is on the page, and the page is as large as the chart.
 * `contain: size` keeps the browser from cutting the drawing at the page's end by a rounding.
 */
export const chartPrintCss = (width: number, height: number) => {
  const own = `[data-slot="${HOST}"]`;
  return `@page { size: ${width}px ${height}px; margin: 0; }
@media print {
  body > :not(${own}) { display: none !important; }
  html, body {
    height: auto !important; min-height: 0 !important; margin: 0 !important;
    padding: 0 !important; overflow: visible !important;
  }
  ${own} {
    position: static !important; left: auto !important;
    width: ${width}px !important; height: ${height}px !important;
    overflow: hidden !important; contain: size;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
}`;
};

/**
 * Prints the chart on one page of its own size through the browser's dialog, where the person
 * saves it as a PDF. `beforePrint` runs once the chart is drawn, just before the dialog opens.
 */
export function printChart(
  chart: Chart,
  look: ChartLook,
  beforePrint?: () => void,
): Promise<void> {
  return onePrint(() =>
    withDrawnChart(chart, look, async ({ host, width, height }) => {
      const style = document.createElement("style");
      style.textContent = chartPrintCss(width, height);
      document.head.append(style);
      // Hidden from assistive technology only while it stands off screen: a PDF takes its
      // structure from what is not hidden.
      host.removeAttribute("aria-hidden");
      host.inert = false;
      try {
        beforePrint?.();
        await openPrintDialog(chart.title);
      } finally {
        style.remove();
      }
    }),
  );
}

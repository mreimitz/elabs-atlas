/**
 * DG-554: a saved chart placed on a story slide (`::chart-asset{ref=ws/<id>}`), drawn static at
 * the revision the story's references answer for this reader and view, with the chart page's own
 * drawing (`ChartFigureSheet`, the sheet a document's placed chart uses). Loaded only when a slide places a chart
 * (`hosted-slide-embeds.ts` imports it lazily), so the chart code never weighs on other stories.
 *
 * - `drawSlideCharts` reads each placed chart's text at that revision through the authorized
 *   snapshot read every card uses (`readPart`), loads its drawing code, and answers the slide renderer's
 *   `embed(node)` markup (`chartEmbedMarkup`). A chart this reader may not see (restricted, a
 *   cycle, over budget) is the placeholder card with the documents' wording and nothing of the
 *   chart; a chart that cannot be read is the card with the documents' note. A reference the
 *   references do not list (not saved yet) keeps the renderer's own placeholder.
 * - The slide is a shadow root the app's styles cannot reach, and its markup is a string. The
 *   markup holds a `slide-chart-sheet` element naming the chart's registered text; this module
 *   defines that element. It mounts the sheet in a light-DOM box of the slide's shadow host,
 *   assigned to a `<slot>` inside the element (as a live canvas is, `live-canvas-mount.tsx`), so
 *   the app's styles draw it while it lays out in the slide's region.
 * - The sheet is laid out at a reading width and scaled to fit the region whole, so its text
 *   reads at slide size and nothing is cut off. It is drawn for paper: nothing animates and
 *   nothing follows the pointer (walkthrough steps on slides are DG-558).
 * - The element carries `data-render-pending` until its sheet is drawn, so a reader (a test, the
 *   print page before it says ready, DG-575) can tell a drawn chart from one still loading.
 */
import { createRoot, type Root } from "react-dom/client";
import { lazy, Suspense } from "react";
import { resolveThemeIsDark, ThemeProvider } from "@elabs-ai/components-tokens";
import type { ResolvedEmbed } from "../document-embeds";
import type { ChartVersion } from "../charts/chart-rows";
import { NO_CONVERTED_CHARTS, type ConvertedCharts } from "../converted-charts";
import { appThemes, themeName } from "../../themes/app-theme";
import { loadChart } from "../../spec/chart-source.mjs";
import { placeholderCard } from "../../story-player/placeholder-adapter";
import { slideNodes } from "../../story-player/slide/slide-steps";
import {
  chartEmbedMarkup,
  isChartEmbed,
  isFailedRead,
  PlacedReadError,
  SLIDE_CHART_ELEMENT,
  type DrawnChart,
  type EmbedNode,
} from "../../story-player/slide/slide-embeds";
import type { PresentationTreeNode } from "../../../server/managed/story-compile.mjs";
import { CHART_FIGURE_LABELS } from "./chart-figure";
import { DOCUMENT_EMBED_LABELS, refusalText } from "./embed-placeholder";
import type { FigureTheme } from "./figure-renderer";
import { readPart } from "./part-content";

const loadSheet = () => import("./chart-figure-sheet");
const ChartFigureSheet = lazy(loadSheet);

/** The chart texts the slides' elements draw, by key; a draw's `release` forgets its own. */
const texts = new Map<
  string,
  {
    text: string;
    theme: FigureTheme | null;
    /** DG-593: the saved version, for a chart that loads its rows; none in print. */
    version?: ChartVersion;
  }
>();
let keys = 0;

/** The width the sheet is laid out at before it is scaled into its region. */
const READING_WIDTH = { min: 480, max: 960 } as const;

const NAME = DOCUMENT_EMBED_LABELS.names["chart-asset"];
const READABLE = new Set(["published", "draft", "withdrawn"]);

const attributesOf = (node: EmbedNode): Record<string, string> =>
  node.attributes && typeof node.attributes === "object"
    ? (node.attributes as Record<string, string>)
    : {};

export interface SlideCharts {
  embed(node: EmbedNode): string | null;
  release(): void;
}

/**
 * Reads and registers every chart `slides` place; resolves when all are read or refused. With
 * `strict` (print, DG-575) a failed read rejects instead of leaving a placeholder.
 */
export async function drawSlideCharts(
  slides: readonly PresentationTreeNode[],
  embeds: readonly ResolvedEmbed[],
  signal?: AbortSignal,
  theme?: FigureTheme,
  strict = false,
  converted: ConvertedCharts = NO_CONVERTED_CHARTS,
): Promise<SlideCharts> {
  defineSlideChartElement();
  const drawn = new Map<string, DrawnChart>();
  const own: string[] = [];
  const release = () => {
    for (const key of own.splice(0)) texts.delete(key);
  };
  const entries = embeds.filter((entry) => entry.name === "chart-asset");
  const nodes = slides.flatMap((slide) =>
    slideNodes(slide).filter((node) => isChartEmbed(node as EmbedNode)),
  ) as EmbedNode[];
  for (const node of nodes) {
    const ref = attributesOf(node).ref;
    if (!ref || drawn.has(ref)) continue;
    // DG-557: a chart of the story's own list is drawn from its text; nothing is asked for it,
    // whatever the references answer about its id.
    const listed = converted.get(ref);
    const entry = entries.find((candidate) => candidate.reference === ref);
    if (listed === undefined && !entry) continue;
    const target = entry?.target;
    if (
      listed === undefined &&
      (!READABLE.has(entry!.status) || !target || target.kind !== "chart")
    ) {
      drawn.set(ref, {
        kind: "placeholder",
        status: entry!.status,
        card: placeholderCard(NAME, refusalText(entry!.status)),
      });
      continue;
    }
    try {
      const text =
        listed ??
        (
          await readPart(
            {
              documentId: target!.documentId,
              revisionId: target!.revisionId,
              publicationId: target!.publicationId ?? null,
            },
            signal,
          )
        ).text;
      if (text === null) throw new Error("no chart text");
      await (await loadSheet()).preloadChart(text);
      const key = `chart-${++keys}`;
      texts.set(key, {
        text,
        theme: theme ?? null,
        version:
          strict || listed !== undefined
            ? undefined
            : {
                documentId: target!.documentId,
                revisionId: target!.revisionId,
                publicationId: target!.publicationId ?? null,
              },
      });
      own.push(key);
      drawn.set(ref, {
        kind: "chart",
        key,
        title:
          listed === undefined
            ? target!.title
            : loadChart(text).chart?.title || NAME,
      });
    } catch (error) {
      if (signal?.aborted) {
        release();
        throw error;
      }
      if (strict && isFailedRead(error)) {
        release();
        throw new PlacedReadError(error);
      }
      drawn.set(ref, {
        kind: "placeholder",
        status: null,
        card: placeholderCard(NAME, CHART_FIGURE_LABELS.couldNotRead),
      });
    }
  }
  return {
    embed: (node) =>
      isChartEmbed(node)
        ? chartEmbedMarkup(
            node,
            drawn.get(attributesOf(node).ref ?? "") ?? null,
          )
        : null,
    release,
  };
}

/** The scheme the chart is drawn in: the caller's, else the page's. */
const schemeOf = (theme: FigureTheme | null): FigureTheme =>
  theme ?? (resolveThemeIsDark() ? "dark" : "light");

let slots = 0;

/** Defines the element once, where custom elements exist (never on the server). */
export function defineSlideChartElement(): void {
  if (typeof customElements === "undefined") return;
  if (customElements.get(SLIDE_CHART_ELEMENT)) return;
  customElements.define(SLIDE_CHART_ELEMENT, SlideChartElement());
}

function SlideChartElement() {
  return class extends HTMLElement {
    #stop: (() => void) | null = null;

    connectedCallback() {
      this.#stop?.();
      const registered = texts.get(this.dataset.chart ?? "");
      if (!registered) {
        this.removeAttribute("data-render-pending");
        return;
      }
      this.setAttribute("data-render-pending", "");
      this.#stop = this.#mount(
        registered.text,
        schemeOf(registered.theme),
        registered.version,
      );
    }

    disconnectedCallback() {
      this.#stop?.();
      this.#stop = null;
    }

    #mount(
      text: string,
      theme: FigureTheme,
      version?: ChartVersion,
    ): () => void {
      const doc = this.ownerDocument;
      const rootNode = this.getRootNode();
      const shadowHost =
        typeof ShadowRoot !== "undefined" && rootNode instanceof ShadowRoot
          ? (rootNode.host as HTMLElement)
          : null;
      const name = `slide-chart-${++slots}`;
      const slot = doc.createElement("slot");
      slot.name = name;
      const box = doc.createElement("div");
      box.slot = name;
      box.setAttribute("data-slot", "slide-chart");
      box.dataset.colorScheme = theme;
      Object.assign(box.style, {
        position: "absolute",
        left: "0",
        top: "0",
        transformOrigin: "0 0",
        pointerEvents: "none",
      });
      this.append(slot);
      (shadowHost ?? this).append(box);

      /** Lays the sheet out at a reading width and scales it to fit the region whole. */
      const sync = () => {
        const width = this.clientWidth;
        const height = this.clientHeight;
        if (!width || !height) return;
        const reading = Math.min(
          READING_WIDTH.max,
          Math.max(READING_WIDTH.min, Math.round(width / 1.6)),
        );
        box.style.width = `${reading}px`;
        const natural = box.offsetHeight || 1;
        const scale = Math.min(width / reading, height / natural);
        const left = (width - reading * scale) / 2;
        const top = (height - natural * scale) / 2;
        box.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
      };
      const resize =
        typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
      resize?.observe(this);
      resize?.observe(box);

      const done = () => {
        sync();
        this.removeAttribute("data-render-pending");
      };
      const drawnNow = () =>
        (box.querySelector('[data-part="chart-sheet"]') ||
          box.querySelector('[data-slot="slide-chart-invalid"]')) &&
        !box.querySelector('[data-part$="-loading"]');
      const watch = new MutationObserver(() => {
        if (drawnNow()) {
          watch.disconnect();
          done();
        }
      });
      watch.observe(box, { subtree: true, childList: true });
      // Never stay pending forever: a sheet that does not finish leaves what it drew.
      const timer = globalThis.setTimeout(() => {
        watch.disconnect();
        done();
      }, 15_000);

      const root: Root = createRoot(box);
      root.render(
        <ThemeProvider
          themes={appThemes}
          defaultTheme={themeName(theme)}
          storageKey={null}
          attributeTarget={box}
        >
          <div className="text-foreground">
            <Suspense
              fallback={
                <div
                  data-part="slide-chart-loading"
                  aria-hidden="true"
                  className="aspect-[16/9] w-full rounded-sm bg-muted"
                />
              }
            >
              <ChartFigureSheet
                text={text}
                paper
                target={version}
                hideHeading={this.dataset.heading === "false"}
                invalid={(note) => (
                  <p
                    data-slot="slide-chart-invalid"
                    className="m-0 rounded-sm border bg-card p-6 text-sm text-muted-foreground"
                  >
                    {note ?? CHART_FIGURE_LABELS.invalid}
                  </p>
                )}
              />
            </Suspense>
          </div>
        </ThemeProvider>,
      );
      return () => {
        watch.disconnect();
        resize?.disconnect();
        globalThis.clearTimeout(timer);
        // Detached while React commits the slide: unmount after it.
        globalThis.setTimeout(() => root.unmount(), 0);
        box.remove();
        slot.remove();
      };
    }
  };
}

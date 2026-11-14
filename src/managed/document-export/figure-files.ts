/**
 * DG-141 step 4: a document figure as the two files the Markdown export
 * writes, its SVG text and a PNG of it.
 *
 * `FigureDrawer` is the seam `buildMarkdownExport` draws through (tests
 * inject one). `drawFigureFiles`, the default, draws exactly what the
 * reading page draws: DG-138's `loadFigureSource` and `drawFigure`
 * (offscreen-figure.tsx) behind DG-138's own renderer core
 * (`createFigureRenderer`: one off-screen layout at a time, the same
 * refusals, `FigureUnsupportedError` included, and the customer audience of
 * step 6), always in the light theme. It keeps a renderer of its own rather
 * than the page's `renderFigure` because that one hands out only object
 * URLs, and the hosted page's `connect-src 'self'` keeps `fetch` from
 * reading a `blob:` URL back into text; here the "URL" the core keeps is
 * the SVG text itself. Nothing is cached after an export
 * (`clearFigureFiles`). The PNG is `io/export.ts`'s `pngBlob` at 2x. Both
 * modules load on first use, so nothing of the canvas loads before an
 * export.
 */
import {
  createFigureRenderer,
  type FigureRenderer,
  type FigureRequest,
} from "../figures/figure-renderer";

export interface FigureFiles {
  /** A standalone SVG document. */
  svg: string;
  /** A PNG of the same picture. */
  png: Uint8Array;
}

/** Draws `request`, or rejects (the export then writes the default text). */
export type FigureDrawer = (
  request: FigureRequest,
  signal?: AbortSignal,
) => Promise<FigureFiles>;

/**
 * The attributes a figure's SVG loses before it goes into an export: the
 * reading canvas's references to other documents (`data-drill` and
 * `data-component` hold a `<uuid>.yaml` file or a `ws/` ref,
 * `data-expanded-from` a process host) and what only an interactive canvas
 * needs (a drill-in's `aria-label` names the referenced document's title,
 * `role`, `tabindex`, tooltips). The file is a picture: its root keeps
 * `role="img"` and its `<title>`, which assistive technology reads instead
 * of anything inside it.
 */
const CANVAS_ONLY_ATTRIBUTES = new Set([
  "data-drill",
  "data-component",
  "data-expanded-from",
  "aria-label",
  "aria-labelledby",
  "aria-description",
  "aria-describedby",
  "aria-roledescription",
  "role",
  "tabindex",
  "title",
]);

// A start tag, its quoted values allowed to hold `>`; one attribute of it.
const START_TAG =
  /<([A-Za-z][^\s/>]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)(\s*\/?)>/g;
const ATTRIBUTE =
  /(\s+)([^\s=/>]+)(?:(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;

/**
 * `svg` (one `XMLSerializer` document) without the canvas-only attributes on
 * any element but the root `<svg>`. The text the figure shows is left as
 * drawn. `buildMarkdownExport` writes every figure's SVG through it.
 */
export function staticSvg(svg: string): string {
  const root = svg.search(/<svg[\s>]/);
  return svg.replace(
    START_TAG,
    (tag, name: string, attributes: string, end: string, offset: number) => {
      if (offset === root) return tag;
      const kept = attributes.replace(
        ATTRIBUTE,
        (attribute, _space: string, key: string) =>
          CANVAS_ONLY_ATTRIBUTES.has(key.toLowerCase()) ? "" : attribute,
      );
      return `<${name}${kept}${end}>`;
    },
  );
}

/** The PNG's pixels per CSS pixel. */
export const FIGURE_PNG_SCALE = 2;

let renderer: FigureRenderer | null = null;

function exportRenderer(): FigureRenderer {
  renderer ??= createFigureRenderer({
    load: async (part, signal) =>
      (await import("../figures/offscreen-figure")).loadFigureSource(
        part,
        signal,
      ),
    draw: async (source, request, signal) =>
      (await import("../figures/offscreen-figure")).drawFigure(
        source,
        request,
        signal,
      ),
    theme: () => "light",
    // The core's "URL" is the SVG text: nothing to create or revoke.
    createUrl: (svg) => svg,
    revokeUrl: () => undefined,
  });
  return renderer;
}

/** The default drawer: the reading page's figure, as SVG text and PNG bytes. */
export const drawFigureFiles: FigureDrawer = async (request, signal) => {
  const figure = await exportRenderer().render(
    { ...request, theme: "light" },
    signal,
  );
  const picture = {
    svg: figure.url,
    width: figure.width,
    height: figure.height,
  };
  const { pngBlob } = await import("../../io/export");
  const { blob } = await pngBlob(picture, FIGURE_PNG_SCALE);
  return { svg: picture.svg, png: new Uint8Array(await blob.arrayBuffer()) };
};

/** Forgets every figure the default drawer kept. */
export function clearFigureFiles(): void {
  renderer?.clear();
}

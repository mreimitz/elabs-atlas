/**
 * DG-224: the live mode of a diagram embed (P16) as the real canvas: the part's `LiveCanvas` (or
 * `VisualLiveCanvas` for `lens=visual`) with `interactive` on, in the embed's region, so the
 * reader pans by dragging and zooms by the wheel, a pinch or a double click, as on the canvas.
 *
 * - The canvas is the read-only component the document figures draw off-screen
 *   (`offscreen-figure.tsx`), compiled from the part as the figure pipeline compiles it
 *   (`figureInputs`). It reads and writes none of the page's stores, so it needs no share of
 *   DG-290's canvas lease (`adapters/canvas-scene.tsx`: one `CanvasPane` at a time, because the
 *   pane's stores are app singletons) and a slide may hold several live embeds beside a canvas
 *   scene.
 * - It lives with the figure pipeline, not in `story-player/slide/`, because it draws in the app's
 *   theme; the slide player itself names no brand (`story-slide-view.test.mjs`).
 * - The slide is a shadow root the app's styles cannot reach; the canvas is a light-DOM child of
 *   the shadow host, assigned to a `<slot>` placed in the embed's viewport, so the app's styles
 *   draw it while it lays out in the region.
 * - The slide's canvas is scaled to its stage (`--sv-scale`). The canvas box is sized in screen
 *   pixels and scaled back by the inverse, so React Flow reads pointer positions 1:1 and the
 *   drawing stays sharp at every stage size.
 * - Keys: none. Nothing in the canvas is focusable (`disableKeyboardA11y`, no focusable nodes):
 *   the story controller owns every key (DG-289). The drawn picture underneath stays the embed's
 *   text alternative (`alt`) and what print and renders show; the canvas is `aria-hidden`, shown
 *   once laid out, and hidden in print (`slideEmbedCss`).
 * - A part that does not compile or lay out keeps the picture with its own pan and zoom
 *   (`attachLiveEmbed`).
 * - DG-324 (owner decision H12): the canvas draws under the story's theme (`live.contentTheme`),
 *   in the scheme it is drawn in, as the drawn picture underneath does (`offscreen-figure.tsx`).
 *   Its own React root reads no context of the slide's, so the scope is set here.
 */
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { ReactFlowProvider } from "../../compat/flow";
import { LiveCanvas } from "../../panes/live-view";
import { VisualLiveCanvas } from "../../visual/visual-live-canvas";
import { appThemes, themeName } from "../../themes/app-theme";
import { ContentArtworkContext } from "../../catalog/content-artwork";
import { ContentThemeScope } from "../../themes/content-theme-context";
import type { LiveEmbedSource } from "../../story-player/slide/slide-embed-figures";
import type { LiveEmbedMount } from "../../story-player/slide/slide-live-embed";
import {
  FigureUnsupportedError,
  type FigureLens,
  type FigureTheme,
} from "./figure-renderer";
import { figureInputs } from "./offscreen-figure";

const NO_PART = { documentId: "", revisionId: "", publicationId: null };

/** The canvas inputs of `live`, falling back to the technical lens as a figure does. */
export function inputsOf(live: LiveEmbedSource) {
  // DG-475: the embed's `figurestyle` / `figurehero` reach the canvas as they reach the still.
  const request = (lens: FigureLens) => ({
    part: NO_PART,
    lens,
    ...(live.display ? { display: live.display } : {}),
  });
  try {
    return figureInputs(live.source, request(live.lens));
  } catch (error) {
    if (live.lens === "visual" && error instanceof FigureUnsupportedError)
      return figureInputs(live.source, request("technical"));
    throw error;
  }
}

let slots = 0;

/**
 * Mounts the interactive canvas of `live` over the live embed `viewport`; returns its unmount
 * function, or null when the part cannot be drawn (the caller keeps the picture).
 */
export function mountLiveCanvas(
  viewport: HTMLElement,
  live: LiveEmbedSource,
  theme: FigureTheme,
): (() => void) | null {
  let inputs: ReturnType<typeof figureInputs>;
  try {
    inputs = inputsOf(live);
  } catch {
    return null;
  }
  const doc = viewport.ownerDocument;
  const rootNode = viewport.getRootNode();
  const shadowHost =
    typeof ShadowRoot !== "undefined" && rootNode instanceof ShadowRoot
      ? (rootNode.host as HTMLElement)
      : null;
  const name = `live-embed-${++slots}`;
  const slot = doc.createElement("slot");
  slot.name = name;
  slot.setAttribute("data-part", "live-canvas");
  const box = doc.createElement("div");
  box.slot = name;
  box.setAttribute("data-slot", "slide-live-canvas");
  box.setAttribute("data-state", "loading");
  box.setAttribute("aria-hidden", "true");
  Object.assign(box.style, {
    position: "absolute",
    left: "0",
    top: "0",
    transformOrigin: "0 0",
    opacity: "0",
    pointerEvents: "none",
    overflow: "hidden",
  });
  viewport.append(slot);
  (shadowHost ?? viewport).append(box);

  /** Sizes the box in screen pixels and scales it back into the slide's canvas pixels. */
  const sync = () => {
    const width = viewport.clientWidth || 1;
    const height = viewport.clientHeight || 1;
    const scale = viewport.getBoundingClientRect().width / width || 1;
    box.style.width = `${width * scale}px`;
    box.style.height = `${height * scale}px`;
    box.style.transform = `scale(${1 / scale})`;
  };
  sync();
  const resize =
    typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
  resize?.observe(viewport);
  if (shadowHost) resize?.observe(shadowHost);
  // The stage sets its scale (`--sv-scale`) after the host resized, so a host resize alone reads
  // the old scale: follow the scale itself.
  const stage = viewport.closest(".sv-stage");
  const scaled = new MutationObserver(sync);
  if (stage)
    scaled.observe(stage, { attributes: true, attributeFilter: ["style"] });

  const ready = () => {
    box.setAttribute("data-state", "ready");
    box.style.opacity = "1";
    box.style.pointerEvents = "auto";
    viewport.setAttribute("data-live-canvas", "ready");
  };
  const watch = new MutationObserver(() => {
    if (box.querySelector('[data-ready="true"] .react-flow__node')) {
      watch.disconnect();
      ready();
    } else if (box.querySelector('[data-status="error"]')) {
      watch.disconnect();
      box.setAttribute("data-state", "error");
    }
  });
  watch.observe(box, { subtree: true, childList: true, attributes: true });

  box.dataset.colorScheme = theme;
  const root = createRoot(box);
  root.render(
    <ThemeProvider
      themes={appThemes}
      defaultTheme={themeName(theme)}
      storageKey={null}
      attributeTarget={box}
    >
      <ContentThemeScope theme={live.contentTheme} scheme={theme}>
        <div className="relative h-full w-full bg-canvas text-foreground">
          <ContentArtworkContext.Provider value={live.artwork}>
            <ReactFlowProvider>
              {inputs.visual ? (
                <VisualLiveCanvas
                  ast={inputs.visual.ast}
                  sources={inputs.visual.sources}
                  headingLevel={2}
                  show="elements"
                  interactive
                />
              ) : (
                <LiveCanvas
                  compiled={inputs.compiled}
                  headingLevel={2}
                  picture
                  show="elements"
                  interactive
                />
              )}
            </ReactFlowProvider>
          </ContentArtworkContext.Provider>
        </div>
      </ContentThemeScope>
    </ThemeProvider>,
  );
  return () => {
    watch.disconnect();
    resize?.disconnect();
    scaled.disconnect();
    // Detached from a layout effect's cleanup, while React commits the slide: unmount after it.
    globalThis.setTimeout(() => root.unmount(), 0);
    box.remove();
    slot.remove();
    viewport.removeAttribute("data-live-canvas");
  };
}

/**
 * The `live` option of `SlideStage`: mounts the canvas of each live embed whose source `sourceOf`
 * knows (`SlideEmbedFigures.liveSource`), else leaves the picture's own pan and zoom.
 */
export function liveCanvasMount(
  sourceOf: (viewport: HTMLElement) => LiveEmbedSource | null,
  theme: FigureTheme,
): LiveEmbedMount {
  return (viewport) => {
    const live = sourceOf(viewport);
    return live ? mountLiveCanvas(viewport, live, theme) : null;
  };
}

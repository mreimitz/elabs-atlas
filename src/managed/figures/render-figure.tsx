/**
 * DG-138: document figures, the public API. A figure is a part (a diagram revision or
 * publication) drawn in the reader's browser by the same read-only canvas the diagram page
 * draws, serialised through the export path and shown as an image. DG-139 reuses this for
 * thumbnails; later DG-138 steps extend what a request may ask for.
 *
 *   renderFigure(request, signal?) -> Promise<Figure>
 *     Draws `request` (or answers from memory) and resolves with `{ url, width, height }`:
 *     an object URL of the SVG and its size in CSS pixels. Show it as `<img src={url}>`, never
 *     as inline markup. The URL belongs to the cache: do not revoke it; it is revoked when
 *     the figure is evicted. Rejects with `FigureUnsupportedError` for what this build cannot
 *     draw (today: the visual lens with a `step` or of a kind that has none, reason `lens`,
 *     and a `step` the part's story does not have, reason `step`; audience `customer` draws
 *     the part without its internal elements), with `FigureDrawError` when the part was read
 *     but cannot be drawn, with the client's error when the part cannot be read, and with an
 *     `AbortError` when `signal` aborts.
 *
 *   useFigure(request | null, target) -> FigureState
 *     The same, lazily: rendering starts only when `target` comes within
 *     `FIGURE_NEAR_MARGIN` of its scroll area (IntersectionObserver), and again when the page
 *     theme changes. A figure already in memory is `ready` at once.
 *
 * Request: `part` names the part by the identities a resolved embed carries (`EmbedEntry.part`):
 * with `publicationId` the publication's pinned snapshot is drawn, else the revision's. Both
 * are fetched through the existing reads, so a part the reader cannot read is never drawn.
 * `theme` defaults to the page's theme.
 *
 * Story steps (step 4): `step` draws one step of the part's story as the diagram page's story
 * mode shows it: the step's targets lit and every other node and flow dimmed, its callouts as
 * lettered pins (kept in the picture), the picture cropped to what the story camera frames for
 * the step (`story/step-frame.ts`: the visible targets with their marker rise and flow paths,
 * widened for a folded target) plus the export's 32 px room, without the title block and
 * legend. `step` is the step's authored id (`"st-2m1"`), or its 1-based position in story
 * order (`2`, the `&step=2` the diagram page reads): the only address of a step written
 * without an id. Only the technical lens draws steps.
 *
 * Visual lens (step 5): `lens: "visual"` draws the diagram page's visual lens (its lanes and
 * capability boxes, title block and legend) for a kind that has one (an architecture diagram),
 * from the part's own component files and catalog (`visual/visual-live-canvas.tsx`); any other
 * kind is refused with reason `lens` when the part is drawn.
 *
 *   figureStory(part, signal?, audience?) -> Promise<FigureStory>
 *     The part's story, steps in order (`{ number, id?, title, text?, callouts }`), compiled
 *     without layout, for a chapter of step figures. `useFigureStory(part, target, audience?)`
 *     is the same, lazily, as `useFigure`. A customer's story (step 6) lists the steps the
 *     customer text keeps, each with its internal number; a step number the customer story
 *     lost is refused when drawn (`step`), so a number never draws a different step.
 *
 * Cost: one off-screen layout at a time; at most `FIGURE_CACHE_LIMIT` figures in memory, keyed
 * by (publication or revision, lens, step, audience, theme, the host design's pictures), least
 * recently used evicted.
 * Nothing is cached on the server or in browser storage. `figure-renderer.ts` holds the logic;
 * `offscreen-figure.tsx` the browser work, loaded on first use.
 */
import { useContentArtwork } from "../../catalog/content-artwork";
import { useDepartingArtwork } from "../../catalog/design-overrides";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { resolveThemeIsDark } from "@elabs-ai/components-tokens";
import { useContentTheme } from "../../themes/content-theme-context";
import {
  FigureUnsupportedError,
  PAPER_DENSITY,
  createFigureRenderer,
  figureKey,
  screenDensity,
  unsupportedFigure,
  type Figure,
  type FigureAudience,
  type FigureRenderer,
  type FigureRequest,
  type FigureTheme,
  type FigureUnsupported,
  type FigurePart,
  type FigureSource,
} from "./figure-renderer";
import type { FigureStory } from "./story-figure-model";
import { startNear, useFigureDisplay } from "./figure-display";

export {
  FIGURE_CACHE_LIMIT,
  FIGURE_NEAR_MARGIN,
  FigureDrawError,
  FigureUnsupportedError,
  figureKey,
} from "./figure-renderer";
export type {
  Figure,
  FigureAudience,
  FigureLens,
  FigurePart,
  FigureRenderer,
  FigureRequest,
  FigureTheme,
  FigureUnsupported,
} from "./figure-renderer";
export type {
  FigureStepAddress,
  FigureStory,
  FigureStoryStep,
} from "./story-figure-model";

/** The page's theme now: `dark` when the applied theme is dark, else `light`. */
export function pageTheme(): FigureTheme {
  return typeof document !== "undefined" && resolveThemeIsDark()
    ? "dark"
    : "light";
}

function subscribeTheme(onChange: () => void): () => void {
  if (typeof document === "undefined" || typeof MutationObserver !== "function")
    return () => undefined;
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "class", "style"],
  });
  return () => observer.disconnect();
}

/** The page's theme, re-read when the document root's theme changes. */
export function usePageTheme(): FigureTheme {
  return useSyncExternalStore(subscribeTheme, pageTheme, () => "light");
}

let shared: FigureRenderer | null = null;

/** Set when `offscreen-figure` is first loaded (it needs the compiler, which loads with it). */
let storyOf: (
  source: FigureSource,
  audience: FigureAudience,
) => FigureStory = () => ({ steps: [] });

/** The app's one figure renderer (and its one cache). */
export function figureRenderer(): FigureRenderer {
  shared ??= createFigureRenderer({
    load: async (part, signal) => {
      const offscreen = await import("./offscreen-figure");
      storyOf = offscreen.storyOfSource;
      return offscreen.loadFigureSource(part, signal);
    },
    draw: async (source, request, signal) =>
      (await import("./offscreen-figure")).drawFigure(source, request, signal),
    // Loaded by then: `load` imported the module before the story is read.
    story: (source, audience) => storyOf(source, audience),
    theme: pageTheme,
    // DG-476 slice 2: an engine frame is drawn for the screen's pixels unless the host says.
    density: screenDensity,
    createUrl: (svg) =>
      URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })),
    revokeUrl: (url) => URL.revokeObjectURL(url),
  });
  return shared;
}

/** Test seam: replace the app's renderer (`null` restores the default on next use). */
export function replaceFigureRenderer(next: FigureRenderer | null): void {
  shared?.clear();
  shared = next;
}

export function renderFigure(
  request: FigureRequest,
  signal?: AbortSignal,
): Promise<Figure> {
  return figureRenderer().render(request, signal);
}

export type FigureState =
  /** Not near the viewport yet. */
  | { status: "waiting" }
  | { status: "loading" }
  | { status: "ready"; figure: Figure }
  /** This build cannot draw the request: show the embed's placeholder. */
  | { status: "unsupported"; reason: FigureUnsupported }
  | { status: "failed"; message: string };

const isAbort = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  (error as { name?: unknown }).name === "AbortError";

function initialState(
  renderer: FigureRenderer,
  request: FigureRequest | null,
): FigureState {
  if (!request) return { status: "waiting" };
  const reason = unsupportedFigure(request);
  if (reason) return { status: "unsupported", reason };
  const hit = renderer.peek(request);
  return hit ? { status: "ready", figure: hit } : { status: "waiting" };
}

export function useFigure(
  request: FigureRequest | null,
  target: RefObject<Element | null>,
): FigureState {
  const theme = usePageTheme();
  const display = useFigureDisplay();
  const { eager, track } = display;
  const renderer = figureRenderer();
  // DG-324: a figure takes the theme of the content it is embedded in (owner decision H12).
  const hostTheme = useContentTheme();
  // DG-569: and the pictures of its design, as far as they differ from the default theme's.
  const hostArtwork = useDepartingArtwork(useContentArtwork());
  // DG-141: a print surface draws for its audience and in its own theme (`figure-display.ts`).
  // A customer surface draws for the customer whatever the request asks.
  const themed = request
    ? {
        ...request,
        ...(display.audience === "customer"
          ? { audience: "customer" as const }
          : {}),
        theme: request.theme ?? display.theme ?? theme,
        ...((request.surface ?? display.surface)
          ? { surface: request.surface ?? display.surface }
          : {}),
        ...(request.contentTheme === undefined && hostTheme
          ? { contentTheme: hostTheme }
          : {}),
        ...(request.artwork === undefined && hostArtwork
          ? { artwork: hostArtwork }
          : {}),
        // DG-476 slice 2: paper draws an engine frame at 300 dpi, a screen at its pixel ratio.
        density:
          request.density ?? (display.paper ? PAPER_DENSITY : screenDensity()),
      }
    : null;
  const key = themed ? figureKey(themed, themed.theme) : null;
  const latest = useRef(themed);
  latest.current = themed;
  const [answer, setAnswer] = useState<{
    key: string;
    state: FigureState;
  } | null>(null);
  useEffect(() => {
    const current = latest.current;
    if (key === null || !current) return;
    const first = initialState(renderer, current);
    if (first.status !== "waiting") {
      // Kept in state, so an eviction while it is shown does not take it away.
      setAnswer({ key, state: first });
      return;
    }
    const element = target.current;
    if (!element) return;
    const controller = new AbortController();
    const stop = startNear(
      element,
      () => {
        setAnswer({ key, state: { status: "loading" } });
        const work = renderer.render(current, controller.signal);
        track?.(work);
        work.then(
          (figure) => {
            if (!controller.signal.aborted)
              setAnswer({ key, state: { status: "ready", figure } });
          },
          (error: unknown) => {
            if (controller.signal.aborted || isAbort(error)) return;
            setAnswer({
              key,
              state:
                error instanceof FigureUnsupportedError
                  ? { status: "unsupported", reason: error.reason }
                  : {
                      status: "failed",
                      message:
                        error instanceof Error ? error.message : String(error),
                    },
            });
          },
        );
      },
      eager,
    );
    return () => {
      stop();
      controller.abort();
    };
  }, [key, renderer, target, eager, track]);
  const state =
    answer && answer.key === key
      ? answer.state
      : initialState(renderer, themed);
  // The figure is shown while it is ready here: its object URL stays readable (the feedback
  // screenshot copies it) even when the cache evicts it meanwhile.
  const shown = state.status === "ready" ? state.figure : null;
  useEffect(
    () => (shown ? renderer.hold(shown) : undefined),
    [renderer, shown],
  );
  return state;
}

/** The part's story, steps in order (see the header). */
export function figureStory(
  part: FigurePart,
  signal?: AbortSignal,
  audience: FigureAudience = "internal",
): Promise<FigureStory> {
  return figureRenderer().story(part, signal, audience);
}

export type FigureStoryState =
  /** Not near the viewport yet. */
  | { status: "waiting" }
  | { status: "loading" }
  | { status: "ready"; story: FigureStory }
  | { status: "failed"; message: string };

/**
 * The part's story, lazily: read when `target` comes within `FIGURE_NEAR_MARGIN` of its scroll
 * area, at once when it is in memory. `null` part: `waiting`.
 */
export function useFigureStory(
  part: FigurePart | null,
  target: RefObject<Element | null>,
  /**
   * Absent: the surface's audience (`figure-display.ts`; the reading page's is internal). Never
   * widens a customer surface.
   */
  audienceOverride?: FigureAudience,
  /**
   * DG-251: read at once, wherever `target` is: the Web presentation numbers its figures in
   * document order, and a story's steps each take a number.
   */
  now = false,
): FigureStoryState {
  const display = useFigureDisplay();
  const { track } = display;
  const eager = display.eager || now;
  // A customer surface reads the customer's story whatever the caller asks (as `useFigure`).
  const audience =
    display.audience === "customer"
      ? "customer"
      : (audienceOverride ?? display.audience);
  const renderer = figureRenderer();
  const key = part
    ? `${part.documentId}|${part.revisionId}|${part.publicationId ?? ""}|${audience}`
    : null;
  const latest = useRef(part);
  latest.current = part;
  const [answer, setAnswer] = useState<{
    key: string;
    state: FigureStoryState;
  } | null>(null);
  useEffect(() => {
    const current = latest.current;
    if (key === null || !current) return;
    const kept = renderer.peekStory(current, audience);
    if (kept) {
      setAnswer({ key, state: { status: "ready", story: kept } });
      return;
    }
    const element = target.current;
    if (!element) return;
    const controller = new AbortController();
    const stop = startNear(
      element,
      () => {
        setAnswer({ key, state: { status: "loading" } });
        const work = renderer.story(current, controller.signal, audience);
        track?.(work);
        work.then(
          (story) => {
            if (!controller.signal.aborted)
              setAnswer({ key, state: { status: "ready", story } });
          },
          (error: unknown) => {
            if (controller.signal.aborted || isAbort(error)) return;
            setAnswer({
              key,
              state: {
                status: "failed",
                message: error instanceof Error ? error.message : String(error),
              },
            });
          },
        );
      },
      eager,
    );
    return () => {
      stop();
      controller.abort();
    };
  }, [key, renderer, target, audience, eager, track]);
  if (answer && answer.key === key) return answer.state;
  const kept = part ? renderer.peekStory(part, audience) : undefined;
  return kept ? { status: "ready", story: kept } : { status: "waiting" };
}

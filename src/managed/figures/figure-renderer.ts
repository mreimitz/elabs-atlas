/**
 * DG-138 step 2: the React-free core of document figures. It keys, queues and caches figure
 * renders; the work itself (fetching a part, laying it out off-screen and serialising it) is
 * injected, so it runs the same in the browser and in tests. `render-figure.tsx` is the public
 * API built on it; read that file's header first.
 *
 * - Key: (publication or revision, lens, step, audience, theme). A cached key renders nothing.
 * - Cache: memory only, at most `FIGURE_CACHE_LIMIT` figures, least recently used evicted with
 *   its object URL revoked. Nothing goes to browser storage or to the server.
 * - Shown figures (`hold`): a figure still on screen keeps its object URL when the cache lets
 *   it go; the URL is revoked once the last holder releases it. A revoked URL keeps painting
 *   the picture already decoded, but nothing can read it again: the feedback screenshot
 *   re-reads every picture it copies and drew a shown, evicted figure blank (GitHub #20).
 * - Queue: one off-screen layout at a time; parts are fetched before they queue. Requests for
 *   a key already in flight share that render; it is cancelled when every requester aborts.
 * - Step 4: a fetched part stays in memory for the next figure of the same part (the last
 *   `FIGURE_SOURCE_LIMIT` parts), so a story chapter fetches its diagram once, not once per step;
 *   a part's story (its steps in order, no layout) is kept the same way.
 */
import type {
  FigureHero,
  FigureStyle,
} from "../../illustration/figure/display.mjs";
import type { ComponentFiles } from "../../spec/compose/resolver";
import type { CatalogLookup } from "../../spec/dialect/catalog-refs";
import type { ConvertedChart } from "../guards";
import type { FigureStepAddress, FigureStory } from "./story-figure-model";
import {
  contentThemeKey,
  type ContentThemeInput,
} from "../../themes/content-root.mjs";

export type FigureLens = "technical" | "visual";
export type FigureAudience = "internal" | "customer";
export type FigureTheme = "light" | "dark";
/**
 * DG-464: how a picture is fitted to where it is shown (`FigureRequest.fit`). `region`: to a
 * slide region, without the kind's sheet (a marketecture's sheet frame and its ratio).
 */
export type FigureFit = "region";
/** The surface a picture is drawn for (`FigureRequest.surface`). */
export type FigureSurface = "light" | "dark";

/** Which part to draw: the identities a document's resolved embed carries (`EmbedEntry.part`). */
export interface FigurePart {
  documentId: string;
  revisionId: string;
  /** Set: the publication's snapshot is drawn; `null`: the revision's. */
  publicationId: string | null;
}

export interface FigureRequest {
  part: FigurePart;
  lens: FigureLens;
  /**
   * Step 4: a story step, drawn as the diagram page's story mode shows it (see
   * `render-figure.tsx`): its `st-` id, or its 1-based position in story order (`&step=n`).
   */
  step?: FigureStepAddress;
  /** Default `internal`. */
  audience?: FigureAudience;
  /** Default: the page's theme when the figure is requested. */
  theme?: FigureTheme;
  /**
   * The surface the picture sits on: `dark` (a document's dark band or quote) draws an
   * illustration's free-standing text in paper so it stays readable, the shapes as on paper.
   * Default `light`.
   */
  surface?: FigureSurface;
  /**
   * DG-177: what the picture shows besides the drawing (a document reference's look). Absent:
   * the whole picture, title block, legend and canvas colour, as the diagram page exports it.
   */
  look?: FigureLook;
  /**
   * DG-468 (one frame per embed): `false` draws the diagram without its ground panel, as
   * `style: { canvas: none }` draws it, because the document's frame around it is the one frame
   * (`diagram-frame.ts` `withoutGround`; a dark canvas keeps its ground). Absent: its own canvas.
   */
  ground?: false;
  /**
   * DG-324 (owner decision H12): the host's theme. A figure embedded in a story or a document is
   * drawn under its host's theme, and its colours bake into the picture. Absent: the corporate
   * default, which draws what a standalone figure draws today.
   */
  contentTheme?: ContentThemeInput | null;
  /**
   * DG-569: the design artwork of the content the figure stands in; a `design/<slug>` picture
   * resolves through it first. Absent: the artwork of `contentTheme`, if it carries any.
   */
  artwork?: FigureArtwork;
  /**
   * DG-464: `region` draws the picture for a slide region: a marketecture in its Canvas lens
   * (no sheet frame) and no kind's sheet ratio around the drawing. Absent: as before.
   */
  fit?: FigureFit;
  /**
   * DG-476: a host override of a figure model's display (`::diagram{figurestyle figurehero}`),
   * laid over the file's own `display` before the compile. Absent: the file's display.
   */
  display?: FigureDisplayOverride;
  /**
   * DG-476 slice 2: device px per CSS px of an engine frame drawn for a figure in a shader style
   * (a screen's pixel ratio, `PAPER_DENSITY` for paper). Absent: the renderer's default (the
   * page's pixel ratio in the app). A figure with no shader style draws the same at any density.
   */
  density?: number;
}

/** DG-476 slice 2: paper's density, 300 dpi over CSS's 96 px to the inch. */
export const PAPER_DENSITY = 300 / 96;

/**
 * DG-476 slice 2: a density as the renderer keys and draws it: a positive number within 1 to 4
 * (paper's 3.125 included), to two decimals; anything else is 1.
 */
export function figureDensity(density: unknown): number {
  if (typeof density !== "number" || !Number.isFinite(density) || density <= 0)
    return 1;
  return Math.round(Math.min(4, Math.max(1, density)) * 100) / 100;
}

/** DG-476 slice 2: a density as a key segment (`px:<density>`), or none at 1. */
export function densityKey(density: unknown): string {
  const value = figureDensity(density);
  return value === 1 ? "" : `px:${value}`;
}

/** DG-476 slice 2: the screen's density (its pixel ratio, 1 to 3), 1 outside a browser. */
export function screenDensity(): number {
  const ratio = (globalThis as { devicePixelRatio?: unknown }).devicePixelRatio;
  return figureDensity(typeof ratio === "number" ? Math.min(3, ratio) : 1);
}

/** DG-476 slice 2: how an engine frame for a shader-style figure in the picture came out. */
export type FigureFrameState = "drawn" | "failed" | "over-budget";

/** DG-476 slice 2: one engine frame of a picture: its style and how it came out. */
export interface FigureFrameReport {
  style: FigureStyle;
  state: FigureFrameState;
  /** The frame as PNG, in bytes (a drawn or over-budget frame). */
  bytes?: number;
  /** The frame's size in device px (a drawn or over-budget frame). */
  width?: number;
  height?: number;
}

/** DG-569: artwork by slug, as a resolved theme holds it (null: retired). */
export type FigureArtwork = Readonly<Record<string, unknown>> | null;

/** DG-569: the artwork a resolved theme carries, or null (no theme, none, or an empty set). */
export function themeArtwork(
  theme: ContentThemeInput | null | undefined,
): FigureArtwork {
  const artwork = (theme as { artwork?: unknown } | null | undefined)?.artwork;
  return artwork &&
    typeof artwork === "object" &&
    !Array.isArray(artwork) &&
    Object.keys(artwork).length
    ? (artwork as FigureArtwork)
    : null;
}

/** DG-569: the artwork `request` is drawn with: its own, else its theme's. */
export const figureArtwork = (
  request: Pick<FigureRequest, "artwork" | "contentTheme">,
): FigureArtwork => request.artwork ?? themeArtwork(request.contentTheme);

/**
 * DG-569: artwork as a key segment (`a:<slug>=<image>.<format>,…`, sorted), or none. It holds
 * everything that decides which file a slug draws, written out, so two sets never share a key.
 */
export function artworkKey(artwork: FigureArtwork): string {
  if (!artwork) return "";
  const pieces = Object.keys(artwork)
    .sort()
    .map((slug) => {
      const piece = artwork[slug] as {
        image?: unknown;
        format?: unknown;
      } | null;
      return piece === null
        ? `${slug}=-`
        : `${slug}=${String(piece?.image ?? "")}.${String(piece?.format ?? "")}`;
    });
  return pieces.length ? `a:${pieces.join(",")}` : "";
}

/** DG-476: the display keys an embed may set over a figure model's own. */
export interface FigureDisplayOverride {
  style?: FigureStyle;
  hero?: FigureHero;
}

/** DG-476: an override as a short key segment (`d:<style>/<hero>`), or none when empty. */
export function displayKey(display: FigureDisplayOverride | undefined): string {
  if (!display || (!display.style && !display.hero)) return "";
  return `d:${display.style ?? ""}/${display.hero ?? ""}`;
}

/**
 * DG-177: what a drawn diagram shows besides its drawing: the canvas colour behind it, the
 * canvas's dots, its title block and its legend.
 */
export interface FigureLook {
  background: boolean;
  dots: boolean;
  titleCard: boolean;
  legend: boolean;
}

/** DG-177: a look as a short key (`b`, `d`, `t`, `l` for each flag that is on, `-` for none). */
export function lookKey(look: FigureLook | undefined): string {
  if (!look) return "";
  const on = [
    look.background ? "b" : "",
    look.dots ? "d" : "",
    look.titleCard ? "t" : "",
    look.legend ? "l" : "",
  ].join("");
  return on || "-";
}

/** A drawn figure: an object URL of its SVG and its size in CSS pixels. */
export interface Figure {
  url: string;
  width: number;
  height: number;
  /**
   * DG-374: the drawn part's kind has the technical/visual switch (`kindHasLensSwitch`), known
   * once it is drawn; absent when the drawing did not say.
   */
  lensSwitch?: boolean;
  /**
   * DG-476 slice 2: the engine frames drawn for the shader-style figures in the picture, in
   * page order; absent when it has none.
   */
  frames?: readonly FigureFrameReport[];
}

/** A part's text and pinned dependencies, as the revision preview compiles them. */
export interface FigureSource {
  yaml: string;
  files: ComponentFiles;
  catalog: CatalogLookup;
  /** DG-557: the converted charts of `yaml` (`converted-charts.tsx`). */
  convertedCharts?: ConvertedChart[];
}

/** A serialised picture (`io/export.ts` `Picture`). */
export interface FigurePicture {
  svg: string;
  width: number;
  height: number;
  /** DG-374: the part's kind has the technical/visual switch (`Figure.lensSwitch`). */
  lensSwitch?: boolean;
  /** DG-476 slice 2: the picture's engine frames (`Figure.frames`). */
  frames?: readonly FigureFrameReport[];
}

export type FigureUnsupported = "lens" | "step" | "audience";

/** The request asks for something this build cannot draw yet; the embed keeps its placeholder. */
export class FigureUnsupportedError extends Error {
  override readonly name = "FigureUnsupportedError";
  constructor(readonly reason: FigureUnsupported) {
    super(`A figure with this ${reason} cannot be drawn yet.`);
  }
}

/** The part was read but could not be drawn (not a diagram, a layout that never settled…). */
export class FigureDrawError extends Error {
  override readonly name = "FigureDrawError";
}

/** How many figures stay in memory. */
export const FIGURE_CACHE_LIMIT = 48;
/** How many fetched parts stay in memory for the next figure of the same part. */
export const FIGURE_SOURCE_LIMIT = 4;
/** How far outside its scroll area a figure starts rendering. */
export const FIGURE_NEAR_MARGIN = "600px";

/**
 * What this build draws: the technical lens, with or without a story step, and the visual lens
 * without one (story figures are technical), for internal readers and, step 6, for customers
 * (`audience: "customer"`: drawn without its internal elements, see `offscreen-figure.tsx`). A
 * step the part's story does not have is refused when the part is drawn (`step`), and so is the
 * visual lens of a kind that has none (`lens`).
 */
export function unsupportedFigure(
  request: FigureRequest,
): FigureUnsupported | null {
  if (request.lens === "visual" && request.step !== undefined) return "lens";
  return null;
}

/** The memory key of a part: its publication, else its revision. */
export function partKey(part: FigurePart): string {
  return part.publicationId
    ? `p:${part.publicationId}`
    : `r:${part.revisionId}`;
}

/** The cache key of a request drawn in `theme`. */
export function figureKey(request: FigureRequest, theme: FigureTheme): string {
  return [
    partKey(request.part),
    request.lens,
    request.step === undefined ? "" : String(request.step),
    request.audience ?? "internal",
    request.theme ?? theme,
    request.surface ?? "light",
    // DG-177: only a request with a look has the segment, so the whole picture keeps its key.
    ...(request.look ? [lookKey(request.look)] : []),
    // DG-468: only a picture drawn without its ground has the segment.
    ...(request.ground === false ? ["g0"] : []),
    // DG-324: only a figure under a theme of its own has the segment.
    ...(contentThemeKey(request.contentTheme)
      ? [`t:${contentThemeKey(request.contentTheme)}`]
      : []),
    // DG-569: only a figure under a design's own artwork has the segment.
    ...(artworkKey(figureArtwork(request))
      ? [artworkKey(figureArtwork(request))]
      : []),
    // DG-464: only a fitted figure has the segment.
    ...(request.fit ? [`f:${request.fit}`] : []),
    // DG-476: only a figure drawn with a display of the host's has the segment.
    ...(displayKey(request.display) ? [displayKey(request.display)] : []),
    // DG-476 slice 2: only a figure drawn at a density other than 1 has the segment.
    ...(densityKey(request.density) ? [densityKey(request.density)] : []),
  ].join("|");
}

export interface FigureRendererDeps {
  /** Fetches the part's text and pinned dependencies. */
  load(part: FigurePart, signal: AbortSignal): Promise<FigureSource>;
  /** Compiles, lays out and serialises one part; never called twice at once. */
  draw(
    source: FigureSource,
    request: FigureRequest & { theme: FigureTheme },
    signal: AbortSignal,
  ): Promise<FigurePicture>;
  /**
   * Step 4: the part's story in order (compile only, no layout), for a chapter. Absent: a part
   * has no story.
   */
  story?(source: FigureSource, audience: FigureAudience): FigureStory;
  /** The page's theme, for a request that names none. */
  theme(): FigureTheme;
  /** DG-476 slice 2: the density for a request that names none; absent: 1. */
  density?(): number;
  createUrl(svg: string): string;
  revokeUrl(url: string): void;
  limit?: number;
}

export interface FigureRenderer {
  /** The figure for `request`: from memory, from a render in flight, or rendered now. */
  render(request: FigureRequest, signal?: AbortSignal): Promise<Figure>;
  /** The cached figure for `request`, without any work; marks it recently used. */
  peek(request: FigureRequest): Figure | undefined;
  /**
   * Step 4: the part's story, its steps in order (fetched once, then from memory). Step 6: as
   * `audience` (default internal) may see it, kept apart per audience; a customer's steps keep
   * their internal numbers.
   */
  story(
    part: FigurePart,
    signal?: AbortSignal,
    audience?: FigureAudience,
  ): Promise<FigureStory>;
  /** The part's story from memory, without any work. */
  peekStory(
    part: FigurePart,
    audience?: FigureAudience,
  ): FigureStory | undefined;
  /** The theme `request` is drawn in. */
  themeOf(request: FigureRequest): FigureTheme;
  /**
   * Marks `figure` as shown until the returned release runs: while any holder keeps it, its
   * object URL is not revoked, even when the cache evicts, replaces or clears the figure.
   */
  hold(figure: Figure): () => void;
  /** Forgets every figure and revokes its URL (a held URL once it is released). */
  clear(): void;
  /** Cached figures (for tests). */
  size(): number;
}

function abortError(): DOMException {
  return new DOMException("The figure was cancelled.", "AbortError");
}

/** Runs one task at a time; a task whose signal aborts while it waits never starts. */
export function createSerialQueue() {
  let running = false;
  const waiting: (() => void)[] = [];
  const next = () => {
    if (running) return;
    const start = waiting.shift();
    if (start) start();
  };
  const run = <T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      const cancel = () => {
        const index = waiting.indexOf(start);
        if (index >= 0) waiting.splice(index, 1);
        reject(abortError());
      };
      const start = () => {
        signal.removeEventListener("abort", cancel);
        running = true;
        let result: Promise<T>;
        try {
          result = task();
        } catch (error) {
          result = Promise.reject(error);
        }
        result.then(resolve, reject).finally(() => {
          running = false;
          next();
        });
      };
      signal.addEventListener("abort", cancel, { once: true });
      waiting.push(start);
      next();
    });
  return {
    run,
    /** Whether a task runs now (for tests). */
    busy: () => running,
    /** Tasks waiting (for tests). */
    waiting: () => waiting.length,
  };
}

interface Job {
  promise: Promise<Figure>;
  controller: AbortController;
  waiters: number;
}

export function createFigureRenderer(deps: FigureRendererDeps): FigureRenderer {
  const limit = deps.limit ?? FIGURE_CACHE_LIMIT;
  const cache = new Map<string, Figure>();
  const jobs = new Map<string, Job>();
  const queue = createSerialQueue();
  const sources = new Map<string, FigureSource>();
  const stories = new Map<string, FigureStory>();
  /** Holders per shown object URL, and the shown URLs the cache has let go. */
  const holders = new Map<string, number>();
  const released = new Set<string>();
  const retire = (url: string) => {
    if (holders.has(url)) released.add(url);
    else deps.revokeUrl(url);
  };

  /** Keeps `value` as the most recent of at most `bound` entries. */
  const keep = <T>(
    map: Map<string, T>,
    key: string,
    value: T,
    bound: number,
  ) => {
    map.delete(key);
    map.set(key, value);
    while (map.size > bound) map.delete(map.keys().next().value!);
  };
  const loadSource = async (
    part: FigurePart,
    signal: AbortSignal,
  ): Promise<FigureSource> => {
    const key = partKey(part);
    const kept = sources.get(key);
    if (kept) {
      keep(sources, key, kept, FIGURE_SOURCE_LIMIT);
      return kept;
    }
    const source = await deps.load(part, signal);
    if (!signal.aborted) keep(sources, key, source, FIGURE_SOURCE_LIMIT);
    return source;
  };

  const themeOf = (request: FigureRequest) => request.theme ?? deps.theme();
  const densityOf = (request: FigureRequest) =>
    figureDensity(request.density ?? deps.density?.() ?? 1);
  const keyOf = (request: FigureRequest) =>
    figureKey({ ...request, density: densityOf(request) }, themeOf(request));
  /** The key with no density: where a picture without engine frames is kept, for any density. */
  const plainKeyOf = (request: FigureRequest) =>
    figureKey({ ...request, density: 1 }, themeOf(request));

  const touch = (key: string): Figure | undefined => {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
    }
    return hit;
  };

  /**
   * DG-476 slice 2: the picture for `request`: the one drawn at its density, else (a density
   * other than 1) the plain one, when that has no engine frame: only a frame depends on the
   * density, so a figure with no shader style is drawn once for the screen and paper alike.
   */
  const lookup = (request: FigureRequest): Figure | undefined => {
    const key = keyOf(request);
    const hit = touch(key);
    if (hit) return hit;
    const plain = plainKeyOf(request);
    if (plain === key) return undefined;
    const kept = cache.get(plain);
    return kept && !kept.frames ? touch(plain) : undefined;
  };

  const remember = (key: string, figure: Figure) => {
    const old = cache.get(key);
    if (old && old.url !== figure.url) retire(old.url);
    cache.delete(key);
    cache.set(key, figure);
    while (cache.size > limit) {
      const [oldest, evicted] = cache.entries().next().value!;
      cache.delete(oldest);
      retire(evicted.url);
    }
  };

  const start = (key: string, request: FigureRequest): Job => {
    const controller = new AbortController();
    const { signal } = controller;
    const theme = themeOf(request);
    const density = densityOf(request);
    const promise = (async () => {
      const source = await loadSource(request.part, signal);
      if (signal.aborted) throw abortError();
      const picture = await queue.run(
        () => deps.draw(source, { ...request, theme, density }, signal),
        signal,
      );
      if (signal.aborted) throw abortError();
      const figure: Figure = {
        url: deps.createUrl(picture.svg),
        width: picture.width,
        height: picture.height,
        ...(picture.lensSwitch !== undefined
          ? { lensSwitch: picture.lensSwitch }
          : {}),
        ...(picture.frames?.length ? { frames: picture.frames } : {}),
      };
      // A picture with no engine frame is the same at every density: kept under the plain key.
      remember(figure.frames ? key : plainKeyOf(request), figure);
      return figure;
    })();
    const job: Job = { promise, controller, waiters: 0 };
    jobs.set(key, job);
    const done = () => {
      if (jobs.get(key) === job) jobs.delete(key);
    };
    promise.then(done, done);
    return job;
  };

  const render = (
    request: FigureRequest,
    signal?: AbortSignal,
  ): Promise<Figure> => {
    const reason = unsupportedFigure(request);
    if (reason) return Promise.reject(new FigureUnsupportedError(reason));
    if (signal?.aborted) return Promise.reject(abortError());
    const key = keyOf(request);
    const hit = lookup(request);
    if (hit) return Promise.resolve(hit);
    const running = jobs.get(key);
    // A render every requester left is being cancelled: a new requester starts afresh.
    const job =
      running && !running.controller.signal.aborted
        ? running
        : start(key, request);
    job.waiters += 1;
    return new Promise<Figure>((resolve, reject) => {
      let settled = false;
      const leave = () => {
        signal?.removeEventListener("abort", cancel);
        job.waiters -= 1;
      };
      const cancel = () => {
        if (settled) return;
        settled = true;
        leave();
        if (job.waiters === 0) job.controller.abort();
        reject(abortError());
      };
      signal?.addEventListener("abort", cancel, { once: true });
      job.promise.then(
        (figure) => {
          if (settled) return;
          settled = true;
          leave();
          resolve(figure);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          leave();
          reject(error);
        },
      );
    });
  };

  const storyKey = (part: FigurePart, audience: FigureAudience) =>
    `${partKey(part)}|${audience}`;
  const story = async (
    part: FigurePart,
    signal: AbortSignal = new AbortController().signal,
    audience: FigureAudience = "internal",
  ): Promise<FigureStory> => {
    if (signal.aborted) throw abortError();
    const key = storyKey(part, audience);
    const kept = stories.get(key);
    if (kept) return kept;
    const source = await loadSource(part, signal);
    if (signal.aborted) throw abortError();
    const outline = deps.story?.(source, audience) ?? { steps: [] };
    keep(stories, key, outline, limit);
    return outline;
  };

  return {
    render,
    peek: (request) =>
      unsupportedFigure(request) ? undefined : lookup(request),
    story,
    peekStory: (part, audience = "internal") =>
      stories.get(storyKey(part, audience)),
    themeOf,
    hold: (figure) => {
      const { url } = figure;
      holders.set(url, (holders.get(url) ?? 0) + 1);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        const left = (holders.get(url) ?? 1) - 1;
        if (left > 0) {
          holders.set(url, left);
          return;
        }
        holders.delete(url);
        if (released.delete(url)) deps.revokeUrl(url);
      };
    },
    clear: () => {
      for (const figure of cache.values()) retire(figure.url);
      cache.clear();
      sources.clear();
      stories.clear();
    },
    size: () => cache.size,
  };
}

/** The nearest ancestor that scrolls vertically: the root a figure's nearness is measured in. */
export function scrollRoot(element: Element): Element | null {
  for (
    let node = element.parentElement;
    node && node !== document.body && node !== document.documentElement;
    node = node.parentElement
  ) {
    const { overflowY } = getComputedStyle(node);
    if (
      overflowY === "auto" ||
      overflowY === "scroll" ||
      overflowY === "overlay"
    )
      return node;
  }
  return null;
}

type ObserverConstructor = new (
  callback: IntersectionObserverCallback,
  options?: IntersectionObserverInit,
) => Pick<IntersectionObserver, "observe" | "disconnect">;

/**
 * Calls `onNear` once, when `target` comes within `margin` of its scroll root (or the
 * viewport), then stops observing. Without IntersectionObserver it calls at once. Returns the
 * function that stops observing.
 */
export function observeNear(
  target: Element,
  onNear: () => void,
  options: {
    root?: Element | null;
    margin?: string;
    Observer?: ObserverConstructor;
  } = {},
): () => void {
  const Observer =
    options.Observer ??
    (typeof IntersectionObserver === "function"
      ? IntersectionObserver
      : undefined);
  if (!Observer) {
    onNear();
    return () => undefined;
  }
  let done = false;
  const observer = new Observer(
    (entries) => {
      if (done || !entries.some((entry) => entry.isIntersecting)) return;
      done = true;
      observer.disconnect();
      onNear();
    },
    {
      root: options.root ?? null,
      rootMargin: options.margin ?? FIGURE_NEAR_MARGIN,
    },
  );
  observer.observe(target);
  return () => {
    done = true;
    observer.disconnect();
  };
}

/**
 * DG-226: the story's print page, the handout of its default route (`print-plan.ts`) as one
 * sheet per page. The browser prints it (`#story/<uuid>&print-pdf`, milestone 4) and the render
 * service loads it (`&render`), so both give the same pages (acceptance 4). With `scene`
 * (`&scene=<key>`) it is that one scene's sheet only, the thumbnail of a scene off the route.
 *
 * - Every sheet is `[data-render-page="<index>"]` with `data-scene` and `data-render-kind`
 *   (`slide` | `static-fallback` | `placeholder`), the service protocol's page markers.
 * - Slides are drawn by `SlideView` in render mode (no motion) at their last beat, so every
 *   fragment shows, with the charts, diagrams and scenes placed on them (DG-575, the player's own
 *   drawer, in light). Native scenes show their adapter's `staticFallback()` (DG-290: text and an
 *   optional picture), read after the adapter's own `load`; an adapter that gave none shows its
 *   `accessibleDescription()`. A chart scene's one sheet holds the chart at every step of its
 *   walkthrough (DG-558, `print-chart.tsx`). Unreadable scenes show the shared placeholder card
 *   (`createPlaceholderAdapter`, "Content unavailable" and the author's fallback, no title).
 * - Headings for the PDF outline, at the levels `headingLevels` gives (sections by depth, a
 *   scene one below its innermost section), so the outline is the tree of sections and scenes:
 *   one per shared section starting on the sheet and one with the scene's title, none for the
 *   scene on a placeholder sheet. On a slide sheet they are visually hidden (the slide shows its
 *   own title) and the slide's own headings lose their heading role (`plainHeadings`), so they
 *   add no bookmarks; on a static-fallback sheet the scene heading is the sheet's visible title.
 *   The scene heading names the sheet (`aria-labelledby`).
 * - Sheet size: the first slide template's optional `printSize` in points, otherwise
 *   `PRINT_PAGE_WIDTH` CSS px wide, high as its canvas (16:9 without slides); `@page` is the same size with no margin, each sheet starts a new page. On
 *   screen a sheet narrower window scales the sheets down (a transform, so the slide's own scale,
 *   read from its layout width, is the printed one).
 * - Paper is light whatever the app's theme (the DG-141 document print does the same). Only a
 *   picture of a design draft asks for the sheets in dark (DG-552, `scheme`).
 * - Ready (`render-signal.ts`): after every sheet's content loaded, every chart drew (also one
 *   placed on a slide, inside its shadow root), every picture settled, the slide fonts loaded and
 *   `document.fonts.ready`. A slide that cannot be read fails the page (`failed`): a handout never
 *   silently loses a readable slide. A slide of a linked story whose
 *   read is refused with 403 or 404 (the reader lost access after the manifest was read) prints
 *   the restricted placeholder instead, untitled and with nothing of that story (`lostSlide`);
 *   the same refusal on a slide of the printed story itself means the reader can no longer open
 *   the story, so the page fails with `http-403` / `http-404`. Network errors and 5xx still fail.
 * - With `render`, `window.__atlasRender.measure()` measures every slide sheet at each of its
 *   beats (`measureSlide`, merged by `mergeMeasured`) and puts the last beat back. Without it, the
 *   page opens the browser's print dialog once when ready and keeps a Print button.
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Button, StatePanel, Text } from "@elabs-ai/components-ui";
import { PUBLICATION_LINK_LABELS } from "../../managed/publication-link";
import type { TemplateManifest } from "../../../server/managed/story-template.mjs";
import { plainText } from "../../../server/managed/story-compile.mjs";
import type { AdapterScene, SceneAdapter } from "../adapter";
import type { StoryManifest } from "../manifest";
import { createPlaceholderAdapter } from "../placeholder-adapter";
import type { LoadedSlide } from "../slide/slide-adapter";
import type { PrintFigure } from "./print-figure";
import { slideFontFamily } from "../slide/slide-fonts";
import {
  resolveContentTheme,
  type ContentThemeInput,
} from "../../themes/content-root.mjs";
import { loadThemeTypefaces } from "../../design/theme-typefaces-client";
import {
  chromeZones,
  measureSlide,
  mergeMeasured,
  type MeasuredDiagnostic,
} from "../slide/slide-measure";
import { canvasOf, SlideView } from "../slide/slide-view";
import {
  finalBeat,
  headingLevels,
  lostSlide,
  planPrintPages,
  type HeadingLevel,
  type FallbackPrintPage,
  type PlaceholderPrintPage,
  type PrintPage,
  type SlidePrintPage,
} from "./print-plan";
import {
  exposeRenderApi,
  renderErrorCode,
  setRenderState,
} from "./render-signal";
import { storyPrintSize } from "./print-size";
import { schemeAttributes, type ColourScheme } from "../../themes/app-theme";

export { PRINT_PAGE_WIDTH } from "./print-size";

export const STORY_PRINT_LABELS = {
  print: "Print",
  preparing: "Preparing the handout…",
  failed: "This story could not be printed",
  slideFailed: (number: number, title: string) =>
    `${title ? `Slide ${number} \u00b7 ${title}` : `Slide ${number}`} could not be drawn.`,
  retry: "Try again",
  /** The label of a diagram sheet's step list (never a heading: it would add a bookmark). */
  steps: "Steps",
} as const;

/** What the print page reads its sheets through (the route's hosted sources, or a harness's). */
export interface PrintSources {
  /** A slide scene's compiled slide and template (`SceneSources.slide`). */
  slide(scene: AdapterScene, signal?: AbortSignal): Promise<LoadedSlide>;
  /** The scene type's adapter (`createAdapterRegistry`), for its static fallback. */
  adapterFor(scene: AdapterScene): SceneAdapter;
  /**
   * A diagram or illustration scene's picture and step titles (`print-figure.ts`); null for any
   * other scene. Absent: the sheet shows its adapter's fallback alone.
   */
  figure?(
    scene: AdapterScene,
    signal?: AbortSignal,
  ): Promise<PrintFigure | null>;
  /**
   * A chart scene drawn with every step (`print-chart.tsx`), a whiteboard scene as its whole
   * board and its steps (`print-whiteboard.tsx`); null for any other scene. Absent:
   * the sheet shows its adapter's fallback alone.
   */
  drawing?(
    scene: AdapterScene,
    signal?: AbortSignal,
  ): Promise<ReactNode | null>;
}

export interface StoryPrintProps {
  readonly manifest: StoryManifest;
  readonly sources: PrintSources;
  /** The render service's load: no toolbar, no dialog, `window.__atlasRender` offered. */
  readonly render?: boolean;
  /** Print this scene's page only, not a route (`&scene=<key>`). */
  readonly scene?: string;
  /** Print this route (`&route=<id>`, owner decision 2026-11-20); the default route without it. */
  readonly route?: string;
  /** The theme the sheets are drawn in; light, the paper's, without it. */
  readonly scheme?: ColourScheme;
  /** Opens the browser's print dialog (default `window.print`); called once when ready. */
  readonly onPrint?: () => void;
  readonly onRetry?: () => void;
}

/** A sheet's loaded content; a slide whose read was refused is a placeholder. */
type Content =
  | { kind: "slide"; loaded: LoadedSlide }
  | {
      kind: "static-fallback";
      text: string;
      /** The adapter's accessible description (DG-290), carried by every sheet. */
      description: string;
      imageUrl: string | null;
      /** DG-476: the note under the picture when its style could not be shown as drawn. */
      note: string | null;
      /** A diagram's story step titles, listed beside its picture (owner report 2026-11-25). */
      steps: readonly string[];
      /** A chart with every step, in place of a picture and a step list (DG-558). */
      drawing: ReactNode | null;
    }
  | { kind: "placeholder"; page: PlaceholderPrintPage };

/**
 * A refused read: the managed client's `ManagedApiError` and the sources' `SceneSourceError`
 * both carry the HTTP status. 403 and 404 mean the reader may no longer read the scene.
 */
export const accessLost = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 403 || status === 404;
};

/**
 * What the failed page says when the reader lost access (403 or 404): Atlas's own restricted
 * wording (the publication link's), never the server's message. Null for any other failure.
 */
export function accessLostDetail(error: unknown): string | null {
  if (!accessLost(error)) return null;
  const status = (error as { status: number }).status;
  return status === 403
    ? PUBLICATION_LINK_LABELS.deniedDetail
    : PUBLICATION_LINK_LABELS.missingDetail;
}

/** A slide of the printed story itself was refused: the reader can no longer open the story. */
class StoryAccessLost extends Error {
  constructor(readonly refusal: unknown) {
    super("story access lost");
    this.name = "StoryAccessLost";
  }
}

type Load =
  | { kind: "loading" }
  /** `code`: the render signal's short reason when it is not `message` (`renderErrorCode`). */
  | { kind: "failed"; message: string; code?: string }
  | { kind: "drawn"; contents: readonly Content[] };

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

/** How long the page waits for a chart to draw before it prints what is there. */
const DRAWING_LIMIT_MS = 15_000;

/** What a drawing carries while it is not drawn: a loading part, or a placed chart's own mark. */
const PENDING = '[data-part$="-loading"], [data-render-pending]';

/** Whether a drawing of `root` (light DOM and slide shadow roots) is still to come. */
export function drawingPending(root: ParentNode): boolean {
  if (root.querySelector(PENDING)) return true;
  for (const host of root.querySelectorAll("section"))
    if (host.shadowRoot?.querySelector(PENDING)) return true;
  return false;
}

/** Every chart of `root` drawn: none is still loading, or the limit passed. */
async function settleDrawings(root: ParentNode): Promise<void> {
  const limit = performance.now() + DRAWING_LIMIT_MS;
  while (drawingPending(root) && performance.now() < limit) await frames();
}

/**
 * The static fallback of a native scene: its adapter loads, gives its fallback, is disposed. A
 * diagram or illustration also gets its part's picture (when the adapter gave none) and its
 * story's step titles (`figure`); the figure is kept until `keep`'s owner lets it go. A chart
 * also gets its drawing (`drawing`).
 */
async function fallbackContent(
  adapter: SceneAdapter,
  signal: AbortSignal,
  figure?: () => Promise<PrintFigure | null>,
  keep?: (release: () => void) => void,
  drawing?: () => Promise<ReactNode | null>,
): Promise<Content> {
  const leftOut = (error: unknown) => {
    if (signal.aborted) throw error;
    // A picture that cannot be drawn is left out; the adapter's text still prints.
    return null;
  };
  const drawn = Promise.all([
    figure ? figure().catch(leftOut) : null,
    drawing ? drawing().catch(leftOut) : null,
  ]);
  // Awaited below; a page left while the adapter loads must not report it as unhandled.
  drawn.catch(() => {});
  try {
    await adapter.load(signal);
  } catch {
    // An adapter that cannot load still has its authored fallback (the runtime's rule).
  }
  try {
    const fallback = adapter.staticFallback();
    // The adapter's sentences repeat the scene's title, marks and all: shown as read.
    const description = plainText(adapter.accessibleDescription()).trim();
    const text = plainText(fallback?.text ?? "").trim() || description;
    const [extra, chart] = await drawn;
    if (extra) keep?.(() => extra.release());
    return {
      kind: "static-fallback",
      text,
      description,
      imageUrl: fallback?.imageUrl ?? extra?.imageUrl ?? null,
      // The note is the figure's: an adapter's own picture has none.
      note: fallback?.imageUrl ? null : (extra?.note ?? null),
      steps: extra?.steps ?? [],
      drawing: chart,
    };
  } finally {
    adapter.dispose();
  }
}

/** Every picture of `root` (light DOM and slide shadow roots) decoded or failed; failed ones hidden. */
async function settlePictures(root: HTMLElement): Promise<void> {
  const images: HTMLImageElement[] = [...root.querySelectorAll("img")];
  for (const host of root.querySelectorAll("section"))
    if (host.shadowRoot)
      images.push(...host.shadowRoot.querySelectorAll("img"));
  await Promise.all(
    images.map((img) =>
      img.decode().catch(() => {
        // A picture that cannot be drawn is left out rather than printed broken.
        if (!img.complete || img.naturalWidth === 0) img.hidden = true;
      }),
    ),
  );
}

/**
 * The template families of the slides in every weight they name, the story theme's own font files
 * (DG-549), then every pending font.
 */
async function settleFonts(
  templates: readonly TemplateManifest[],
  themes: readonly (ContentThemeInput | null | undefined)[],
) {
  const fonts = document.fonts;
  if (!fonts) return;
  await Promise.all(
    themes.map((theme) =>
      theme ? loadThemeTypefaces(resolveContentTheme(theme).typefaces) : [],
    ),
  );
  const wanted = new Set<string>();
  for (const template of templates) {
    const family = slideFontFamily(template);
    if (!family) continue;
    const weights = Object.values(
      (template as { fonts?: { weights?: Record<string, number> } }).fonts
        ?.weights ?? { regular: 400 },
    );
    for (const weight of weights) wanted.add(`${weight} 36px "${family}"`);
  }
  await Promise.all(
    [...wanted].map((font) => fonts.load(font).catch(() => [])),
  );
  await fonts.ready;
}

/** The print-only rules: the page box, one sheet per page, nothing of the screen frame. */
function printCss(width: number, height: number): string {
  return `@page { size: ${width}px ${height}px; margin: 0; }
@media print {
  html, body, #root { height: auto !important; min-height: 0 !important; overflow: visible !important; background: none !important; }
  [data-slot="story-print"] { min-height: 0 !important; background: none !important; }
  [data-slot="story-print-bar"] { display: none !important; }
  [data-slot="story-print-sheets"] { display: block !important; padding: 0 !important; }
  [data-slot="story-print-frame"] { width: auto !important; height: auto !important; margin: 0 !important; box-shadow: none !important; }
  [data-slot="story-print-frame"] + [data-slot="story-print-frame"] { break-before: page; }
  [data-render-page] { transform: none !important; break-inside: avoid; }
}
[data-slot="story-print"][data-outline="false"] [data-slot="story-print-outline"] { display: none; }
[data-render-page] { -webkit-print-color-adjust: exact; print-color-adjust: exact; }`;
}

/**
 * Headings that name the sheet in the PDF outline without being seen. Chromium builds the
 * outline from painted headings only: `sr-only` (clipped to nothing) leaves no bookmark, and so
 * does a box too small to hold a glyph (its text is culled, measured 2026-11-06). The headings
 * are painted at body size in transparent ink, laid over the sheet's top corner (out of the flow,
 * no pointer events), and clipped to the sheet's width. The transparent text can still be
 * selected and copied in the PDF; it repeats the sheet's own titles.
 */
const OUTLINE_BOX =
  "pointer-events-none absolute top-0 left-0 w-full overflow-hidden select-none";
const OUTLINE_ONLY =
  "m-0 text-body font-normal whitespace-nowrap text-transparent";

/**
 * A title as the reader sees it: the slide draws `==Value==` as a highlighted "Value", so the
 * outline, the hidden headings and a fallback sheet's title and text carry it without the marks
 * (owner report 2026-11-25: the PDF outline read "AI is everywhere. ==Value== is not.").
 */
export const shownTitle = (title: string) => plainText(title);

/** `h1`…`h6` by level. */
const headingTag = (level: HeadingLevel) => `h${level}` as const;

/** The sheet's bookmark headings; the scene heading is left to the sheet when `showTitle`. */
function Headings({
  page,
  titleId,
  showTitle = false,
}: {
  page: PrintPage;
  /** The scene heading's id (the sheet's `aria-labelledby`). */
  titleId?: string;
  showTitle?: boolean;
}) {
  const levels = headingLevels(page);
  const Title = headingTag(levels.title);
  if (!levels.sections.length && (page.title === null || showTitle))
    return null;
  return (
    <div data-slot="story-print-outline" className={OUTLINE_BOX}>
      {levels.sections.map(({ title, level }, i) => {
        const Section = headingTag(level);
        return (
          <Section key={i} className={OUTLINE_ONLY}>
            {shownTitle(title)}
          </Section>
        );
      })}
      {page.title !== null && !showTitle ? (
        <Title id={titleId} className={OUTLINE_ONLY}>
          {shownTitle(page.title)}
        </Title>
      ) : null}
    </div>
  );
}

interface SlideHandle {
  measure(): Promise<MeasuredDiagnostic[]>;
}

function SlideSheet({
  page,
  loaded,
  titleId,
  register,
}: {
  page: SlidePrintPage;
  loaded: LoadedSlide;
  titleId: string;
  register: (index: number, handle: SlideHandle | null) => void;
}) {
  const last = finalBeat(loaded.slide.beats);
  const [beat, setBeat] = useState(last);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const count = Math.max(1, loaded.slide.beats);
    const zones = chromeZones(loaded.template);
    const canvas = canvasOf(loaded.template);
    register(page.index, {
      async measure() {
        const runs: MeasuredDiagnostic[][] = [];
        try {
          for (let b = 0; b < count; b++) {
            flushSync(() => setBeat(b));
            await frames();
            // Nothing placed on the slide may still be drawing when it is measured.
            if (host.current) await settleDrawings(host.current);
            await document.fonts?.ready;
            const slide = host.current
              ?.querySelector("section")
              ?.shadowRoot?.querySelector(
                '.sv-layer:not([data-phase="leave"]) .pr-slide',
              );
            if (!slide) throw new Error(`slide ${page.key} drew no slide`);
            runs.push(measureSlide(slide, zones, canvas));
          }
        } finally {
          flushSync(() => setBeat(last));
          await frames();
          if (host.current) await settleDrawings(host.current);
        }
        return mergeMeasured(runs);
      },
    });
    return () => register(page.index, null);
  }, [page, loaded, last, register]);
  return (
    <>
      <Headings page={page} titleId={titleId} />
      <div ref={host} className="grid size-full place-items-center">
        <SlideView
          slide={loaded.slide}
          manifest={loaded.template}
          beat={beat}
          contentTheme={loaded.contentTheme}
          mode="render"
          plainHeadings
          label={shownTitle(page.title)}
          {...(loaded.options ? { options: loaded.options } : {})}
        />
      </div>
    </>
  );
}

function FallbackSheet({
  page,
  text,
  description,
  imageUrl,
  note,
  steps,
  drawing,
  titleId,
}: {
  page: FallbackPrintPage;
  text: string;
  description: string;
  imageUrl: string | null;
  note: string | null;
  steps: readonly string[];
  drawing: ReactNode | null;
  titleId: string;
}) {
  const Title = headingTag(headingLevels(page).title);
  const descriptionId = useId();
  const stepsId = useId();
  // The description is the sheet's accessible description; when it is the text shown, it is
  // not repeated (the text is then what the group is described by).
  // A drawn chart says what the adapter's composed text would: only an authored text stands
  // under it.
  const shownText = drawing && !page.scene.fallback?.trim() ? "" : text;
  const extra = description !== "" && description !== shownText;
  return (
    <>
      <Headings page={page} showTitle />
      <div
        data-slot="story-print-fallback"
        role="group"
        aria-labelledby={titleId}
        aria-describedby={extra ? descriptionId : undefined}
        className="flex size-full min-h-0 flex-col gap-4 overflow-hidden bg-background p-10 text-foreground"
      >
        <Title
          id={titleId}
          className="shrink-0 text-title font-semibold break-words"
        >
          {shownTitle(page.title)}
        </Title>
        {drawing ? (
          <div
            data-slot="story-print-fallback-drawing"
            className="min-h-0 flex-1"
          >
            {drawing}
          </div>
        ) : imageUrl || steps.length ? (
          // The picture fills the sheet's middle; a diagram's steps are listed beside it.
          <div className="flex min-h-0 flex-1 gap-6">
            {imageUrl ? (
              <img
                data-slot="story-print-fallback-image"
                src={imageUrl}
                alt={text}
                className="size-full min-h-0 min-w-0 flex-1 rounded-md border object-contain"
              />
            ) : null}
            {steps.length ? (
              <div
                data-slot="story-print-fallback-steps"
                className={
                  imageUrl
                    ? "flex w-64 shrink-0 flex-col gap-2 overflow-hidden"
                    : "flex flex-1 flex-col gap-2 overflow-hidden"
                }
              >
                <Text as="p" id={stepsId} className="text-muted-foreground">
                  {STORY_PRINT_LABELS.steps}
                </Text>
                <ol
                  aria-labelledby={stepsId}
                  className="m-0 flex list-decimal flex-col gap-1 pl-5"
                >
                  {steps.map((step, i) => (
                    <li key={i} className="break-words">
                      {step}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </div>
        ) : null}
        {/* DG-476: short and quiet, in the caption style, under the figure; paper only. */}
        {imageUrl && note && !drawing ? (
          <Text
            as="p"
            data-slot="story-print-figure-note"
            className="shrink-0 text-caption text-muted-foreground"
          >
            {note}
          </Text>
        ) : null}
        {shownText ? (
          <Text
            as="p"
            data-slot="story-print-fallback-text"
            className="shrink-0"
          >
            {shownText}
          </Text>
        ) : null}
        {extra ? (
          <p
            id={descriptionId}
            data-slot="story-print-fallback-description"
            className="sr-only"
          >
            {description}
          </p>
        ) : null}
      </div>
    </>
  );
}

function PlaceholderSheet({ page }: { page: PlaceholderPrintPage }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const adapter = createPlaceholderAdapter(page.placeholder);
    void adapter.render(el);
    return () => adapter.dispose();
  }, [page]);
  return (
    <>
      <Headings page={page} />
      <div ref={box} className="size-full" />
    </>
  );
}

/** One sheet: its page's content, named by its scene heading. */
function Sheet({
  page,
  content,
  style,
  register,
  outline,
}: {
  page: PrintPage;
  content: Content | undefined;
  outline: boolean;
  style: CSSProperties;
  register: (index: number, handle: SlideHandle | null) => void;
}) {
  const titleId = useId();
  // A slide the reader lost access to prints as the placeholder it now is.
  const shown =
    content?.kind === "placeholder" && page.kind === "slide"
      ? content.page
      : page;
  return (
    <section
      data-render-page={shown.index}
      data-scene={shown.key}
      data-render-kind={shown.kind}
      aria-labelledby={outline && shown.title !== null ? titleId : undefined}
      aria-label={
        !outline && shown.title !== null ? shownTitle(shown.title) : undefined
      }
      className="relative overflow-hidden bg-background text-foreground"
      style={style}
    >
      {shown.kind === "slide" && content?.kind === "slide" ? (
        <SlideSheet
          page={shown}
          loaded={content.loaded}
          titleId={titleId}
          register={register}
        />
      ) : shown.kind === "static-fallback" &&
        content?.kind === "static-fallback" ? (
        <FallbackSheet
          page={shown}
          text={content.text}
          description={content.description}
          imageUrl={content.imageUrl}
          note={content.note}
          steps={content.steps}
          drawing={content.drawing}
          titleId={titleId}
        />
      ) : shown.kind === "placeholder" ? (
        <PlaceholderSheet page={shown} />
      ) : null}
    </section>
  );
}

export function StoryPrint({
  manifest,
  sources,
  render = false,
  scene,
  route,
  scheme = "light",
  onPrint,
  onRetry,
}: StoryPrintProps) {
  const planned = useMemo((): { pages: PrintPage[] } | { error: string } => {
    try {
      return {
        pages: planPrintPages(
          manifest,
          scene !== undefined
            ? { scenes: [scene] }
            : route !== undefined
              ? { route }
              : {},
        ),
      };
    } catch (error) {
      return {
        error:
          error instanceof Error && error.message
            ? error.message
            : STORY_PRINT_LABELS.failed,
      };
    }
  }, [manifest, scene, route]);
  const pages = "pages" in planned ? planned.pages : null;
  const [load, setLoad] = useState<Load>(
    "error" in planned
      ? { kind: "failed", message: planned.error }
      : { kind: "loading" },
  );
  const [ready, setReady] = useState(false);
  const sheets = useRef<HTMLDivElement>(null);
  const handles = useRef(new Map<number, SlideHandle>());
  const register = useCallback((index: number, handle: SlideHandle | null) => {
    if (handle) handles.current.set(index, handle);
    else handles.current.delete(index);
  }, []);

  // Read every sheet's content.
  useEffect(() => {
    if (!pages) return;
    const abort = new AbortController();
    // The figures the sheets show, let go when the sheets are read again or leave.
    const releases: (() => void)[] = [];
    // One that arrives after the sheets left is let go at once.
    const keep = (release: () => void) => {
      if (abort.signal.aborted) release();
      else releases.push(release);
    };
    setRenderState("loading");
    void (async () => {
      try {
        const contents = await Promise.all(
          pages.map(async (page): Promise<Content> => {
            if (page.kind === "slide")
              try {
                const loaded = await sources.slide(page.scene, abort.signal);
                if (loaded.release) keep(loaded.release);
                return { kind: "slide", loaded };
              } catch (error) {
                if (abort.signal.aborted) throw error;
                // Access lost since the manifest was read: a slide of the story itself means the
                // story can no longer be opened (the page fails); a linked story's slide prints
                // as the placeholder it would now be.
                if (accessLost(error)) {
                  if (page.scene.documentId === manifest.story)
                    throw new StoryAccessLost(error);
                  return {
                    kind: "placeholder",
                    page: lostSlide(page, manifest.story),
                  };
                }
                throw new Error(
                  STORY_PRINT_LABELS.slideFailed(page.index + 1, page.title),
                );
              }
            if (page.kind === "static-fallback")
              return fallbackContent(
                sources.adapterFor(page.scene),
                abort.signal,
                sources.figure
                  ? () => sources.figure!(page.scene, abort.signal)
                  : undefined,
                keep,
                sources.drawing
                  ? () => sources.drawing!(page.scene, abort.signal)
                  : undefined,
              );
            return { kind: "placeholder", page };
          }),
        );
        if (!abort.signal.aborted) setLoad({ kind: "drawn", contents });
      } catch (error) {
        if (abort.signal.aborted) return;
        if (error instanceof StoryAccessLost) {
          // The panel shows the reason; the render signal only its short code.
          const cause = error.refusal;
          setLoad({
            kind: "failed",
            message: accessLostDetail(cause) ?? STORY_PRINT_LABELS.failed,
            code: renderErrorCode(cause),
          });
          return;
        }
        setLoad({
          kind: "failed",
          message:
            error instanceof Error && error.message
              ? error.message
              : STORY_PRINT_LABELS.failed,
        });
      }
    })();
    return () => {
      abort.abort();
      for (const release of releases) release();
    };
  }, [pages, sources, manifest.story]);

  useEffect(() => {
    if (load.kind === "failed")
      setRenderState("failed", load.code ?? load.message);
  }, [load]);

  const templates = useMemo(
    () =>
      load.kind === "drawn"
        ? load.contents.flatMap((c) =>
            c.kind === "slide" ? [c.loaded.template] : [],
          )
        : [],
    [load],
  );
  const slideThemes = useMemo(
    () =>
      load.kind === "drawn"
        ? load.contents.flatMap((c) =>
            c.kind === "slide" ? [c.loaded.contentTheme] : [],
          )
        : [],
    [load],
  );

  // Drawn: wait for charts, pictures and fonts, then say ready.
  useEffect(() => {
    if (load.kind !== "drawn") return;
    let live = true;
    void (async () => {
      try {
        await frames();
        if (sheets.current) {
          await settleDrawings(sheets.current);
          await settlePictures(sheets.current);
        }
        await settleFonts(templates, slideThemes);
        await frames();
        if (!live) return;
        setReady(true);
        setRenderState("ready");
      } catch (error) {
        if (live)
          setRenderState(
            "failed",
            error instanceof Error ? error.message : "settle failed",
          );
      }
    })();
    return () => {
      live = false;
    };
  }, [load, templates, slideThemes]);

  // The service's measure hook.
  useEffect(() => {
    if (!render || !ready) return;
    return exposeRenderApi({
      async measure() {
        const runs: MeasuredDiagnostic[][] = [];
        const order = [...handles.current.entries()].sort(
          (a, b) => a[0] - b[0],
        );
        for (const [, handle] of order) runs.push(await handle.measure());
        return { diagnostics: mergeMeasured(runs) };
      },
    });
  }, [render, ready]);

  const print = useCallback(() => {
    const before = document.title;
    if (manifest.title) document.title = manifest.title;
    try {
      (onPrint ?? (() => window.print()))();
    } finally {
      document.title = before;
    }
  }, [manifest.title, onPrint]);

  // The browser's print: the dialog once, when ready.
  const printed = useRef(false);
  useEffect(() => {
    if (render || !ready || printed.current) return;
    printed.current = true;
    print();
  }, [render, ready, print]);

  // A route uses its first slide's physical print size, or the legacy canvas ratio.
  const { width, height } = storyPrintSize(templates[0]);
  const outline = templates[0]?.printOutline !== false;

  // On screen, a column narrower than a sheet scales the sheets down.
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = sheets.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const inner =
        el.clientWidth -
        parseFloat(style.paddingLeft || "0") -
        parseFloat(style.paddingRight || "0");
      setScale(inner > 0 ? Math.min(1, inner / width) : 1);
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, load.kind]);

  if (load.kind !== "drawn" || !pages)
    return (
      <div
        data-slot="story-print"
        data-state={load.kind}
        className="grid min-h-dvh w-full place-items-center bg-background p-6 text-foreground"
      >
        {load.kind === "loading" ? (
          <StatePanel
            kind="loading"
            title={STORY_PRINT_LABELS.preparing}
            className="w-full max-w-lg"
          />
        ) : (
          <StatePanel
            kind="error"
            title={STORY_PRINT_LABELS.failed}
            description={load.kind === "failed" ? load.message : undefined}
            className="w-full max-w-lg"
            actions={
              onRetry ? (
                <Button onClick={onRetry}>{STORY_PRINT_LABELS.retry}</Button>
              ) : undefined
            }
          />
        )}
      </div>
    );

  const sheetStyle: CSSProperties = {
    width,
    height,
    transform: scale < 1 ? `scale(${scale})` : undefined,
    transformOrigin: "top left",
  };
  return (
    <div
      data-slot="story-print"
      data-state={ready ? "ready" : "drawn"}
      data-render={render ? "true" : undefined}
      data-outline={outline ? undefined : "false"}
      className={
        render
          ? "min-h-dvh w-full"
          : "min-h-dvh w-full bg-muted text-foreground"
      }
    >
      <style>{printCss(width, height)}</style>
      {render ? null : (
        <div
          data-slot="story-print-bar"
          className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b bg-background px-4 py-2"
        >
          <p className="min-w-0 truncate text-body font-medium">
            {manifest.title}
          </p>
          <Button disabled={!ready} onClick={print}>
            {STORY_PRINT_LABELS.print}
          </Button>
        </div>
      )}
      <div
        ref={sheets}
        data-slot="story-print-sheets"
        {...schemeAttributes(scheme)}
        className={
          render
            ? "flex flex-col items-start"
            : "flex flex-col items-center gap-6 p-6 max-sm:gap-3 max-sm:p-3"
        }
      >
        {pages.map((page, i) => {
          const content = load.contents[i];
          return (
            <div
              key={page.key}
              data-slot="story-print-frame"
              className={render ? undefined : "shadow-md"}
              style={{
                width: Math.round(width * scale),
                height: Math.round(height * scale),
              }}
            >
              <Sheet
                page={page}
                content={content}
                style={sheetStyle}
                register={register}
                outline={outline}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

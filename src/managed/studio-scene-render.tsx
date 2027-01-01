/**
 * Owner report 2026-11-15 ("in the story map i need real rendered slides and not just
 * illustrations"): the story map's cards draw their scene in the browser, the way the slide
 * editor and the document figures already do, instead of waiting on the server's thumbnail
 * service (which only draws the last saved revision).
 *
 * - A slide scene is drawn with the shipped slide renderer (`SlideView`) from the deck the page
 *   compiles from the text it holds, so a card shows the next edit at once, saved or not. Every
 *   build is shown (its last beat), with no motion.
 * - A diagram or illustration scene is drawn by the document figure renderer (`useFigure`) from
 *   the part the story's session manifest names for it (its document, revision and
 *   publication), so only what this person may read is drawn. The technical lens unless the
 *   scene asks for the visual one; a part without a visual lens falls back to technical.
 * - DG-558: a chart scene is the whole chart, drawn by the chart page's own sheet from the part the
 *   manifest names (`ChartCardPicture`); the card is the scene, not one of its steps.
 * - Nothing is drawn until the card nears the viewport; once drawn a card keeps its drawing.
 * - Any other scene, or one this module cannot draw (no template yet, a slide not in the deck,
 *   a diagram the manifest does not name), returns null, and the caller's fallback (the
 *   thumbnail service's picture, else the card's schematic) stays in charge.
 * - A restricted scene is never asked for (the map's `PreviewBand` never asks).
 */
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { StoryScene } from "../../server/managed/story-envelope.mjs";
import type { Chart } from "../spec/chart-source.mjs";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import { usePreviewVisible } from "../home/use-preview-visible";
import {
  editorDeck,
  slideIconText,
  useIcons,
} from "../story-editor/slides-pane";
import type { StoryTemplateState } from "../story-editor/template-load";
import type { StudioExtensions } from "../story-studio/extensions";
import type { DeckSlide } from "../story-player/slide/slide-deck";
import {
  SlideView,
  canvasOf,
  type SlideRenderOptions,
} from "../story-player/slide/slide-view";
import {
  isPlaceholder,
  type ReadableScene,
  type StoryManifest,
} from "../story-player/manifest";
import {
  StaticScene,
  type PreviewAdapterFor,
} from "../story-player/present/presenter-previews";
import type { ContentThemeInput } from "../themes/content-root.mjs";
import {
  useFigure,
  type FigureLens,
  type FigurePart,
  type FigureRequest,
  type FigureStepAddress,
} from "./figures/render-figure";
import type { FigureLook } from "./figures/figure-renderer";
import { readPart } from "./figures/part-content";
import { templatePreviewResolve } from "./template-preview-model";

/** What a slide card needs to draw its slide. */
export interface LiveSlides {
  /** The page's deck, compiled from the text it holds (`editorDeck`). */
  deck: readonly DeckSlide[];
  template: TemplateManifest;
  contentTheme?: ContentThemeInput | null;
  options?: SlideRenderOptions;
}

/** Holds `true` once `visible` has been true: a card drawn once stays drawn. */
function useSeen(visible: boolean): boolean {
  const [seen, setSeen] = useState(visible);
  useEffect(() => {
    if (visible) setSeen(true);
  }, [visible]);
  return seen || visible;
}

/**
 * One slide, scaled into the card's band edge to edge (the band is a default scene's 16:9), at
 * the template's ratio: a template of another ratio, or the taller compact band, is centred on
 * the muted band.
 */
export function SlideCardPicture({
  slide,
  template,
  contentTheme,
  options,
}: {
  slide: DeckSlide;
  template: TemplateManifest;
  contentTheme?: ContentThemeInput | null;
  options?: SlideRenderOptions;
}) {
  const { ref, visible } = usePreviewVisible();
  const seen = useSeen(visible);
  const { width, height } = canvasOf(template);
  return (
    <div
      ref={ref}
      data-slot="studio-card-thumbnail"
      data-thumbnail={seen ? "slide" : "loading"}
      className="absolute inset-0 grid place-items-center bg-muted"
      style={{ containerType: "size" }}
    >
      {seen ? (
        <div
          data-slot="studio-card-slide"
          inert
          aria-hidden="true"
          className="overflow-hidden bg-card"
          style={{
            width: `min(100cqw, calc(100cqh * ${width} / ${height}))`,
            aspectRatio: `${width} / ${height}`,
          }}
        >
          <SlideView
            slide={slide}
            manifest={template}
            beat={Math.max(0, slide.beats - 1)}
            mode="render"
            plainHeadings
            contentTheme={contentTheme}
            options={options}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * A diagram or illustration part, drawn by the figure renderer. Transparent until the picture is
 * ready, so the card's schematic shows while it is drawn and stays when it cannot be.
 */
export function FigureCardPicture({
  part,
  lens,
  look,
  step,
}: {
  part: FigurePart;
  lens: FigureLens;
  /** What it shows besides the drawing; absent: the whole exported picture (the map's cards). */
  look?: FigureLook;
  /** A story step (1-based position); dropped when the part's story has no such step. */
  step?: FigureStepAddress;
}) {
  const { ref } = usePreviewVisible();
  const [asked, setAsked] = useState<FigureLens>(lens);
  useEffect(() => setAsked(lens), [lens]);
  const [stepOn, setStepOn] = useState(true);
  useEffect(() => setStepOn(true), [step]);
  const request: FigureRequest = {
    part,
    lens: asked,
    ...(look ? { look } : {}),
    ...(stepOn && step !== undefined ? { step } : {}),
  };
  const state = useFigure(request, ref);
  useEffect(() => {
    // A part with no visual lens is drawn in its technical one, as a slide embed is.
    if (state.status === "unsupported" && asked === "visual")
      setAsked("technical");
    // A step its story does not have: the whole drawing, never an empty frame.
    else if (state.status === "unsupported" && stepOn && step !== undefined)
      setStepOn(false);
  }, [state.status, asked, stepOn, step]);
  useEffect(() => {
    if (state.status === "failed" && asked === "visual") setAsked("technical");
  }, [state.status, asked]);
  const ready = state.status === "ready";
  return (
    <div
      ref={ref}
      data-slot="studio-card-thumbnail"
      data-thumbnail={
        ready
          ? "figure"
          : state.status === "failed" || state.status === "unsupported"
            ? "sketch"
            : "loading"
      }
      className={ready ? "absolute inset-0 bg-card p-2" : "absolute inset-0"}
    >
      {ready ? (
        // DG-411 fix round 1: the board cropped a diagram's sheet header and its largest nodes.
        // A block picture the size of the padded frame, letterboxed by `object-contain`, keeps
        // the whole figure inside; a grid track around it sized itself to the picture's own
        // height instead, so a tall figure overflowed the frame and was cut.
        <img
          src={state.figure.url}
          alt=""
          data-slot="studio-card-picture"
          draggable={false}
          className="block size-full object-contain"
        />
      ) : null}
    </div>
  );
}

const ChartStepFigure = lazy(() =>
  import("./figures/chart-step-figure").then((module) => ({
    default: module.ChartStepFigure,
  })),
);

const TableChartStep = lazy(() =>
  import("./figures/chart-step-figure").then((module) => ({
    default: module.TableChartStep,
  })),
);

interface PartChart {
  readonly chart: Chart | null;
  /** DG-593: the text of a chart that reads a table, which loads its rows where it is drawn. */
  readonly table: string | null;
  readonly status: "loading" | "ready" | "failed";
}

const NO_PART_CHART: PartChart = {
  chart: null,
  table: null,
  status: "loading",
};

/** The chart `part` holds, read once `wanted`; null until then and when it cannot be read. */
function usePartChart(part: FigurePart, wanted: boolean) {
  const { documentId, revisionId, publicationId } = part;
  const [read, setRead] = useState<PartChart>(NO_PART_CHART);
  useEffect(() => {
    if (!wanted) return;
    const abort = new AbortController();
    setRead(NO_PART_CHART);
    void Promise.all([
      readPart({ documentId, revisionId, publicationId }, abort.signal),
      import("./figures/chart-step-figure"),
    ])
      .then(async ([content, figure]) => {
        const text = content.text ?? "";
        if (figure.tableChartOutline(text)) return { chart: null, table: text };
        return { chart: await figure.prepareChart(text), table: null };
      })
      .catch(() => ({ chart: null, table: null }))
      .then((found) => {
        if (!abort.signal.aborted)
          setRead({
            ...found,
            status: found.chart || found.table ? "ready" : "failed",
          });
      });
    return () => abort.abort();
  }, [documentId, revisionId, publicationId, wanted]);
  return read;
}

/**
 * DG-558: a chart part, drawn whole. Transparent until the chart is read, so the card's schematic
 * shows while it loads and stays when it cannot be read.
 */
export function ChartCardPicture({ part }: { part: FigurePart }) {
  const { ref, visible } = usePreviewVisible();
  const { chart, table, status } = usePartChart(part, useSeen(visible));
  return (
    <div
      ref={ref}
      data-slot="studio-card-thumbnail"
      data-thumbnail={
        status === "ready"
          ? "chart"
          : status === "failed"
            ? "sketch"
            : "loading"
      }
      className={
        status === "ready" ? "absolute inset-0 bg-card p-2" : "absolute inset-0"
      }
    >
      {chart ? (
        <div inert aria-hidden="true" className="size-full">
          <Suspense fallback={null}>
            <ChartStepFigure chart={chart} step={null} />
          </Suspense>
        </div>
      ) : table !== null ? (
        <div inert aria-hidden="true" className="flex size-full flex-col">
          <Suspense fallback={null}>
            <TableChartStep
              target={{ ...part, text: table }}
              step={null}
              interactive={false}
              gapLine={false}
            />
          </Suspense>
        </div>
      ) : null}
    </div>
  );
}

const partOf = (entry: ReadableScene): FigurePart => ({
  documentId: entry.documentId,
  revisionId: entry.revisionId,
  publicationId: entry.publicationId ?? null,
});

/** The part the session manifest names for a diagram, illustration or chart scene, if any. */
export function scenePart(
  manifest: StoryManifest | null,
  sceneId: string,
): FigurePart | null {
  const entry = manifest?.scenes.find((s) => s.id === sceneId);
  if (!entry || isPlaceholder(entry)) return null;
  if (
    entry.type !== "diagram" &&
    entry.type !== "illustration" &&
    entry.type !== "chart"
  )
    return null;
  return partOf(entry);
}

/**
 * A scene's live drawing for its map card, or null when this module cannot draw it (the caller's
 * fallback then decides).
 */
export function liveScenePicture(
  scene: StoryScene,
  slides: LiveSlides | null,
  manifest: StoryManifest | null,
): ReactNode | null {
  const id = scene.id;
  if (!id) return null;
  if (scene.type === "slide") {
    const slide = slides?.deck.find((d) => d.id === id);
    if (!slides || !slide) return null;
    return (
      <SlideCardPicture
        key={`slide:${id}`}
        slide={slide}
        template={slides.template}
        contentTheme={slides.contentTheme}
        options={slides.options}
      />
    );
  }
  if (scene.type === "diagram" || scene.type === "illustration") {
    const part = scenePart(manifest, id);
    if (!part) return null;
    return (
      <FigureCardPicture
        key={`figure:${id}:${part.publicationId ?? part.revisionId}`}
        part={part}
        lens={scene.entry.lens === "visual" ? "visual" : "technical"}
      />
    );
  }
  if (scene.type === "chart") {
    const part = scenePart(manifest, id);
    if (!part) return null;
    return (
      <ChartCardPicture
        key={`chart:${id}:${part.publicationId ?? part.revisionId}`}
        part={part}
      />
    );
  }
  return null;
}

const NO_DECK = {
  compilation: { tree: { slides: [] } },
  deck: [] as readonly DeckSlide[],
} as const;

/**
 * The page's deck for the map's slide cards, compiled from the text it holds under the story's
 * template, with the slide editor's renderer options (the template's resolver and icons). Null
 * until the template is read.
 */
export function useLiveSlides(
  text: string,
  template: StoryTemplateState,
): LiveSlides | null {
  const ready = template.status === "ready" ? template.template : null;
  const compiled = useMemo(() => {
    if (!ready) return null;
    try {
      return editorDeck(text, ready);
    } catch {
      return null;
    }
  }, [text, ready]);
  const iconsLoaded = useIcons(
    (compiled ?? NO_DECK).compilation as Parameters<typeof useIcons>[0],
    (ready?.manifest ?? null) as TemplateManifest,
  );
  const manifest = ready?.manifest ?? null;
  const options = useMemo<SlideRenderOptions | undefined>(
    () =>
      manifest
        ? {
            resolve: templatePreviewResolve,
            icon: (ref: string) => slideIconText(ref, manifest),
          }
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- iconsLoaded: the cache grew
    [manifest, iconsLoaded],
  );
  return useMemo(
    () =>
      ready && compiled
        ? {
            deck: compiled.deck,
            template: ready.manifest,
            contentTheme: ready.contentTheme ?? null,
            options,
          }
        : null,
    [ready, compiled, options],
  );
}

/**
 * The map's `sceneThumbnail`: the scene drawn live when this module can draw it, else what
 * `fallback` (the thumbnail service) answers, else null (the card's schematic).
 */
export function liveSceneThumbnails(
  slides: LiveSlides | null,
  manifest: StoryManifest | null,
  fallback: StudioExtensions["sceneThumbnail"],
): Required<Pick<StudioExtensions, "sceneThumbnail">> {
  return {
    sceneThumbnail: (scene, context) =>
      liveScenePicture(scene, slides, manifest) ??
      fallback?.(scene, context) ??
      null,
  };
}

/** Mounts its children once the box nears the viewport, and keeps them. */
function WhenSeen({ children }: { children: ReactNode }) {
  const { ref, visible } = usePreviewVisible();
  const seen = useSeen(visible);
  return (
    <div
      ref={ref}
      data-slot="studio-card-thumbnail"
      data-thumbnail={seen ? "scene" : "loading"}
      className="absolute inset-0 bg-muted"
    >
      {seen ? children : null}
    </div>
  );
}

/**
 * DG-412 (RS-32 v2 target-26, visual review round 2): the presenter's "Next press" draws a diagram
 * or illustration as the stage shows it, the canvas and its dots, without the sheet's title block
 * and legend that the exported picture (the map's cards) carries.
 */
export const NEXT_PRESS_LOOK: FigureLook = {
  background: true,
  dots: true,
  titleCard: false,
  legend: false,
};

/**
 * The figure request for "Next press" at `beat`: the stage's look, and the beat's story step (a
 * diagram has one beat per step, beat 0 the first) when the scene has more than one beat. Null
 * for a scene the figure renderer does not draw.
 */
export function nextPressFigure(
  entry: ReadableScene,
  beat: number,
): FigureRequest | null {
  if (entry.type !== "diagram" && entry.type !== "illustration") return null;
  const beats = entry.beats ?? 1;
  return {
    part: {
      documentId: entry.documentId,
      revisionId: entry.revisionId,
      publicationId: entry.publicationId ?? null,
    },
    lens: "technical",
    look: NEXT_PRESS_LOOK,
    ...(beats > 1
      ? { step: Math.min(Math.max(0, Math.trunc(beat)), beats - 1) + 1 }
      : {}),
  };
}

/** "Next press" for a diagram or illustration (`nextPressFigure`); null for any other scene. */
export function nextPressPicture(
  entry: ReadableScene,
  beat: number,
): ReactNode | null {
  const request = nextPressFigure(entry, beat);
  if (!request) return null;
  return (
    <FigureCardPicture
      key={`next:${entry.id}:${entry.publicationId ?? entry.revisionId}`}
      part={request.part}
      lens={request.lens}
      look={request.look}
      step={request.step}
    />
  );
}

/**
 * The presenter's story map (owner report 2026-11-15): a readable scene drawn as the presenter's
 * previews draw it. A slide or image scene through the session's preview adapter at its last beat
 * (the adapter letterboxes the slide in the card's band); a diagram or illustration by the figure
 * renderer and a chart whole by its own sheet, from the part the session manifest names. Null for
 * every other scene, so the caller's thumbnail-service picture stays in charge.
 */
export function presenterScenePicture(
  adapterFor: PreviewAdapterFor | undefined,
): (entry: ReadableScene, lens: FigureLens) => ReactNode | null {
  return (entry, lens) => {
    if (adapterFor && (entry.type === "slide" || entry.type === "image"))
      return (
        <WhenSeen key={`scene:${entry.id}`}>
          <StaticScene scene={entry} adapterFor={adapterFor} />
        </WhenSeen>
      );
    if (entry.type === "diagram" || entry.type === "illustration")
      return (
        <FigureCardPicture
          key={`figure:${entry.id}:${entry.publicationId ?? entry.revisionId}`}
          part={{
            documentId: entry.documentId,
            revisionId: entry.revisionId,
            publicationId: entry.publicationId ?? null,
          }}
          lens={lens}
        />
      );
    if (entry.type === "chart")
      return (
        <ChartCardPicture
          key={`chart:${entry.id}:${entry.publicationId ?? entry.revisionId}`}
          part={partOf(entry)}
        />
      );
    return null;
  };
}

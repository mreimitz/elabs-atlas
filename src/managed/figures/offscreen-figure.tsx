/**
 * DG-138 step 2: the browser work behind a figure, loaded on first use (`render-figure.tsx`
 * imports it dynamically, so the document preview does not load the canvas until a figure
 * nears the viewport).
 *
 * `loadFigureSource` reads a part through the existing reads, authorized as they are: the
 * publication's pinned snapshot when the embed names a publication, else the revision's.
 * `drawFigure` compiles it as the revision preview does, mounts the same read-only canvas
 * (`LiveCanvas` in a `ReactFlowProvider`, under a scoped `ThemeProvider`) in its own React root
 * on a fixed-size host outside the visible page, waits for the layout (`data-ready`),
 * serialises it through the export path (`pictureOfCanvas` with that canvas) and unmounts.
 * The host is `inert` and `aria-hidden`; nothing is written anywhere.
 *
 * Step 4: a request with `step` draws the same canvas with that step (`LiveCanvas`'s
 * `storyStep`: lit and dimmed as the page's story mode, callout pins kept in the picture) and
 * crops the picture to the step's camera frame (`storyStepFrame`), read from this canvas's own
 * React Flow instance. The story store is never read or written. `storyOfSource` gives a part's
 * story without layout, for a chapter.
 *
 * Step 5: `lens: "visual"` mounts the visual lens's read-only canvas instead
 * (`VisualLiveCanvas`, built from the part's own component files and catalog, never the page's)
 * under the same theme, waits for its fit and serialises it the same way. A kind without a
 * visual lens is refused before anything is mounted (`FigureUnsupportedError("lens")`).
 *
 * Step 6: a request with `audience: "customer"` compiles the part with its internal elements
 * left out (`customerSource`: the diagram text and every component file of the snapshot, before
 * composition), so the figure is laid out again without them, and a step left without targets
 * is refused as one the story does not have.
 */
import { withFigureDisplay } from "./figure-display-override";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { ReactFlowProvider, useReactFlow } from "../../compat/flow";
import {
  pictureOfCanvas,
  type Box,
  type PictureOptions,
} from "../../io/export";
import { LiveCanvas } from "../../panes/live-view";
import { kindHasLensSwitch } from "../../chrome/kind-chrome";
import {
  VisualLiveCanvas,
  visualLensOf,
} from "../../visual/visual-live-canvas";
import { diagramKind } from "../../spec/dialect/types";
import { SEQ_PARTICIPANT_TYPE } from "../../spec/flow-spec/sequence";
import { compileText, type CompiledDiagram } from "../../state/compile-text";
import { withMarketectureLayout } from "../../state/marketecture-graph";
import { storyStepFrame } from "../../story/step-frame";
import type { ResolvedStoryStep } from "../../story/types";
import { edgePath } from "../../story/use-story-camera";
import { appThemes, themeName } from "../../themes/app-theme";
import { ContentThemeScope } from "../../themes/content-theme-context";
import { ContentArtworkContext } from "../../catalog/content-artwork";
import { IllustrationSurfaceContext } from "../../illustration/kind/surface-context";
import {
  FigureFramesContext, // DG-476
  LiveFiguresContext, // DG-474
  type FigureFrameEntry,
} from "../../nodes/illustration/use-live-figure";
import { createFrameRegistry, drawEngineFrames } from "./engine-frames";
import {
  CustomerOmissionError,
  customerSourceSteps,
  type StepsKept,
} from "../../viewer/customer-omission";
import { snapshotCatalog, snapshotComponentFiles } from "../component-files";
import { managedClient } from "../store";
import { withoutGround } from "./diagram-frame";
import {
  FigureDrawError,
  FigureUnsupportedError,
  figureArtwork,
  type FigureAudience,
  type FigureFrameReport,
  type FigureLook,
  type FigurePart,
  type FigurePicture,
  type FigureRequest,
  type FigureSource,
  type FigureTheme,
} from "./figure-renderer";
import {
  customerStepNumbers,
  figureStory,
  figureStoryStep,
  type FigureStory,
} from "./story-figure-model";

/** The off-screen canvas's size; the picture is the whole diagram at zoom 1 regardless. */
export const FIGURE_STAGE = { width: 1280, height: 800 } as const;
/** How long a layout may take before the figure is reported as not drawn. */
const LAYOUT_WAIT_MS = 20_000;

export async function loadFigureSource(
  part: FigurePart,
  signal: AbortSignal,
): Promise<FigureSource> {
  const client = managedClient();
  const snapshot = part.publicationId
    ? (await client.getPublicationSnapshot(part.publicationId, signal)).snapshot
    : await client.getRevisionSnapshot(
        part.documentId,
        part.revisionId,
        signal,
      );
  return {
    yaml: snapshot.root.yaml,
    files: snapshotComponentFiles(snapshot),
    catalog: snapshotCatalog(snapshot),
    convertedCharts: snapshot.root.convertedCharts,
  };
}

function abortError(): DOMException {
  return new DOMException("The figure was cancelled.", "AbortError");
}

const frame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** The canvases a figure waits for: `LiveCanvas`, and step 5's `VisualLiveCanvas`. */
type FigureCanvasSlot = "live-canvas" | "visual-live-canvas";

/**
 * Resolves with the laid-out canvas element; rejects on abort, at once when the canvas reports a
 * failed layout (`data-status="error"`), or after `LAYOUT_WAIT_MS`. Exported for tests.
 */
export function laidOut(
  host: Pick<HTMLElement, "querySelector">,
  signal: AbortSignal,
  slot: FigureCanvasSlot = "live-canvas",
): Promise<HTMLElement> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = globalThis.setInterval(() => {
      if (signal.aborted) {
        globalThis.clearInterval(poll);
        reject(abortError());
        return;
      }
      if (host.querySelector(`[data-slot="${slot}"][data-status="error"]`)) {
        globalThis.clearInterval(poll);
        reject(new FigureDrawError("The diagram could not be laid out."));
        return;
      }
      const canvas = host.querySelector<HTMLElement>(
        `[data-slot="${slot}"][data-ready="true"]`,
      );
      if (canvas?.querySelector(".react-flow__node")) {
        globalThis.clearInterval(poll);
        resolve(canvas);
      } else if (Date.now() - started > LAYOUT_WAIT_MS) {
        globalThis.clearInterval(poll);
        reject(new FigureDrawError("The diagram could not be laid out."));
      }
    }, 50);
  });
}

type ReactFlowInstance = ReturnType<typeof useReactFlow>;

function compileSource(
  source: FigureSource,
  display?: FigureRequest["display"],
): CompiledDiagram {
  // DG-476: the embed's figure style over the file's own, in the copy compiled here.
  return compileText(withFigureDisplay(source.yaml, display), {
    files: source.files,
    catalog: source.catalog,
  });
}

/**
 * DG-468 (one frame per embed): the compiled part as `request` draws it: without its ground
 * panel when the document's frame is the one frame (`ground: false`), never touching its text.
 */
function groundOf(
  compiled: CompiledDiagram,
  request: FigureRequest,
): CompiledDiagram {
  if (request.ground !== false || !compiled.ast) return compiled;
  const ast = withoutGround(compiled.ast);
  return ast === compiled.ast ? compiled : { ...compiled, ast };
}

/** A compiled part with everything a figure draws from. */
type DrawableDiagram = CompiledDiagram & {
  graph: NonNullable<CompiledDiagram["graph"]>;
  spec: NonNullable<CompiledDiagram["spec"]>;
  view: NonNullable<CompiledDiagram["view"]>;
};

function drawable(compiled: CompiledDiagram): compiled is DrawableDiagram {
  return Boolean(
    compiled.ok && compiled.graph && compiled.spec && compiled.view,
  );
}

/** Step 6: what an audience may see of the part, and which written story steps that keeps. */
interface AudienceView {
  shown: FigureSource;
  steps: StepsKept;
}

function audienceView(
  source: FigureSource,
  audience: FigureAudience | undefined,
): AudienceView {
  if (audience !== "customer") return { shown: source, steps: "all" };
  try {
    const { source: shown, steps } = customerSourceSteps(source);
    return { shown, steps };
  } catch (error) {
    if (error instanceof CustomerOmissionError)
      throw new FigureDrawError("This part cannot be drawn for customers.");
    throw error;
  }
}

/** Step 6: what `audience` may see of the part (exported for tests). */
export function audienceSource(
  source: FigureSource,
  audience: FigureAudience | undefined,
): FigureSource {
  return audienceView(source, audience).shown;
}

/**
 * The internal step number of each step `compiled` (the shown text, compiled) has, or
 * `undefined` when they cannot be matched (see `customerStepNumbers`).
 */
function stepNumbers(
  view: AudienceView,
  source: FigureSource,
  compiled: CompiledDiagram,
): number[] | undefined {
  if (view.steps === "all")
    return (compiled.view?.story.steps ?? []).map((_, index) => index + 1);
  if (view.steps === "unknown") return undefined;
  return customerStepNumbers(compileSource(source), compiled, view.steps);
}

/**
 * The part's story in order, compiled without layout (a chapter's steps). For a customer: the
 * steps the customer text keeps, each numbered as the internal story numbers it, so a chapter's
 * number never names a different step.
 */
export function storyOfSource(
  source: FigureSource,
  audience: FigureAudience = "internal",
): FigureStory {
  const view = audienceView(source, audience);
  const compiled = compileSource(view.shown);
  if (!(compiled.ok && compiled.graph && compiled.spec && compiled.view))
    throw new FigureDrawError("This part cannot be drawn.");
  const story = figureStory(compiled);
  if (view.steps === "all") return story;
  const numbers = stepNumbers(view, source, compiled);
  if (!numbers)
    throw new FigureDrawError(
      "This part's story cannot be shown for customers.",
    );
  return {
    ...story,
    steps: story.steps.map((step, index) => ({
      ...step,
      number: numbers[index]!,
    })),
  };
}

/**
 * What a figure request draws, decided before anything is mounted (exported for tests): the
 * compiled part as its audience may see it, for the visual lens the AST and sources the visual
 * canvas gets, and the story step. Throws the request's refusal.
 */
export function figureInputs(
  source: FigureSource,
  request: FigureRequest,
): {
  compiled: DrawableDiagram;
  visual: {
    ast: NonNullable<CompiledDiagram["ast"]>;
    sources: FigureSource;
  } | null;
  step: ResolvedStoryStep | undefined;
} {
  // What the request's audience may see: the customer text and component files for a customer,
  // used for the compile and for the visual lens alike.
  const view = audienceView(source, request.audience);
  const shown = view.shown;
  const compiled = groundOf(compileSource(shown, request.display), request);
  if (!drawable(compiled))
    throw new FigureDrawError("This part cannot be drawn.");
  // An empty diagram never gets a node to wait for: refuse it before anything is mounted, so it
  // does not hold the one-layout queue.
  if (compiled.graph.nodes.length === 0)
    throw new FigureDrawError("This diagram has nothing to draw.");
  // Step 5: the visual lens exists for a kind with the technical/visual switch only, without a
  // story step (story figures are technical), and draws the boxes the visual pane draws; none
  // of that is mounted to find out.
  let visual: {
    ast: NonNullable<CompiledDiagram["ast"]>;
    sources: FigureSource;
  } | null = null;
  if (request.lens === "visual") {
    if (
      !compiled.ast ||
      request.step !== undefined ||
      !kindHasLensSwitch(diagramKind(compiled.spec))
    )
      throw new FigureUnsupportedError("lens");
    // One choice of sources for the check and the canvas alike: the audience's.
    visual = { ast: compiled.ast, sources: shown };
    let boxes: number;
    try {
      boxes = visualLensOf(visual.ast, visual.sources).boxes.length;
    } catch {
      throw new FigureDrawError("This part cannot be drawn.");
    }
    if (boxes === 0)
      throw new FigureDrawError("This diagram has nothing to draw.");
  }
  // Step 4: a step the story does not have is refused before anything is mounted. Step 6: a
  // number is read in the internal numbering, so a customer never gets a different step.
  let step: ResolvedStoryStep | undefined;
  if (request.step !== undefined) {
    if (typeof request.step === "number" && view.steps !== "all") {
      const index =
        stepNumbers(view, source, compiled)?.indexOf(request.step) ?? -1;
      step = index < 0 ? undefined : compiled.view.story.steps[index];
    } else step = figureStoryStep(compiled, request.step);
    if (!step) throw new FigureUnsupportedError("step");
  }
  return { compiled, visual, step };
}

/** Hands this canvas's own React Flow instance out (never the page's: it has its provider). */
function FlowProbe({ into }: { into: { current: ReactFlowInstance | null } }) {
  into.current = useReactFlow();
  return null;
}

/** The step's camera frame on the laid-out canvas, in flow units (`storyStepFrame`). */
function stepCrop(
  step: ResolvedStoryStep,
  flow: ReactFlowInstance,
  canvas: HTMLElement,
): Box | null {
  const box = (id: string) => {
    const node = flow.getInternalNode(id);
    if (!node || node.hidden) return undefined;
    return {
      x: node.internals.positionAbsolute.x,
      y: node.internals.positionAbsolute.y,
      width: node.measured.width ?? node.width ?? 0,
      height: node.measured.height ?? node.height ?? 0,
    };
  };
  return storyStepFrame(step, {
    nodes: flow.getNodes(),
    edges: flow.getEdges(),
    box,
    flowBox: (id) => {
      const path = edgePath(canvas, id);
      if (!path) return undefined;
      const b = path.getBBox();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    },
    pinX: (id) => {
      const node = flow.getInternalNode(id);
      if (!node || node.hidden || node.type !== SEQ_PARTICIPANT_TYPE)
        return undefined;
      const width = node.measured.width ?? node.width ?? 0;
      return node.internals.positionAbsolute.x + width / 2;
    },
  });
}

/** DG-177: the picture options of a document reference's look; none for the whole picture. */
export function lookOptions(look: FigureLook | undefined): PictureOptions {
  if (!look) return {};
  return {
    transparent: !look.background,
    dots: look.dots,
    titleBlock: look.titleCard,
    legend: look.legend,
  };
}

/**
 * DG-374: the picture of `request`, with whether its kind has the technical/visual switch (the
 * Web figure frame offers the switch only then, once the figure is drawn).
 */
export async function drawFigure(
  source: FigureSource,
  request: FigureRequest & { theme: FigureTheme },
  signal: AbortSignal,
): Promise<FigurePicture> {
  const inputs = figureInputs(source, request);
  const { compiled } = inputs;
  const picture = await drawPicture(inputs, request, signal);
  return {
    ...picture,
    lensSwitch:
      Boolean(compiled.ast) && kindHasLensSwitch(diagramKind(compiled.spec)),
  };
}

/**
 * DG-464: what a request fitted to a slide region (`fit: "region"`) draws: a marketecture laid
 * out in its Canvas lens (the scene without the `mk/sheet` frame; the document's sheet intent
 * still shapes the regions), and a picture without the kind's sheet ratio. Without `fit`, the
 * compiled diagram and no option, exactly as before.
 */
export function regionFit<
  T extends Pick<CompiledDiagram, "graph" | "marketecture">,
>(
  compiled: T,
  fit: FigureRequest["fit"],
): { compiled: T; options: PictureOptions } {
  if (fit !== "region") return { compiled, options: {} };
  return {
    compiled:
      compiled.marketecture && compiled.graph
        ? {
            ...compiled,
            graph: withMarketectureLayout(compiled.graph, "canvas"),
          }
        : compiled,
    options: { sheetRatio: false },
  };
}

/** What a figure stage draws under: the page's theme, the host's theme and surface, the art. */
type StageLook = Pick<FigureRequest, "contentTheme" | "surface" | "artwork"> & {
  theme: FigureTheme;
};

/**
 * A fixed-size host outside the visible page, `inert` and `aria-hidden`, with its own React root
 * and the frame registry its shader-style figures announce themselves to (DG-476).
 */
function openStage(look: StageLook) {
  const host = document.createElement("div");
  host.dataset.slot = "figure-stage";
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  Object.assign(host.style, {
    position: "fixed",
    left: `-${FIGURE_STAGE.width * 4}px`,
    top: "0",
    width: `${FIGURE_STAGE.width}px`,
    height: `${FIGURE_STAGE.height}px`,
    overflow: "hidden",
    pointerEvents: "none",
  });
  host.dataset.colorScheme = look.theme;
  document.body.append(host);
  const root = createRoot(host);
  const frameRegistry = createFrameRegistry();
  return {
    host,
    frameRegistry,
    render(canvas: ReactNode) {
      root.render(
        <ThemeProvider
          themes={appThemes}
          defaultTheme={themeName(look.theme)}
          storageKey={null}
          attributeTarget={host}
        >
          <ContentThemeScope theme={look.contentTheme} scheme={look.theme}>
            <div className="relative h-full w-full bg-canvas text-foreground">
              <IllustrationSurfaceContext.Provider
                value={look.surface ?? "light"}
              >
                {/* DG-474: a picture is the still; no live figure starts off screen. */}
                <LiveFiguresContext.Provider value={false}>
                  <FigureFramesContext.Provider value={frameRegistry.add}>
                    <ContentArtworkContext.Provider value={figureArtwork(look)}>
                      <ReactFlowProvider>{canvas}</ReactFlowProvider>
                    </ContentArtworkContext.Provider>
                  </FigureFramesContext.Provider>
                </LiveFiguresContext.Provider>
              </IllustrationSurfaceContext.Provider>
            </div>
          </ContentThemeScope>
        </ThemeProvider>,
      );
    },
    close() {
      root.unmount();
      host.remove();
    },
  };
}

/**
 * DG-476 slice 3: the engine frames of a compiled document's figures in a shader style, for an
 * offline page. The document is drawn on a stage as a picture would be (`drawPicture`), and
 * `select` picks, in the order the figures announced themselves, the ones to draw (the
 * publisher's budget leaves the rest out); each is drawn at `density` and handed to `onFrame`.
 * Resolves with each drawn entry's report; a document that does not lay out resolves with none.
 */
export async function drawDocumentFrames(
  compiled: CompiledDiagram,
  look: StageLook & { density: number },
  signal: AbortSignal,
  {
    select,
    onFrame,
  }: {
    select: (entries: FigureFrameEntry[]) => FigureFrameEntry[];
    onFrame: (entry: FigureFrameEntry, url: string) => void;
  },
): Promise<{ entry: FigureFrameEntry; report: FigureFrameReport }[]> {
  if (!drawable(compiled) || !compiled.graph.nodes.length) return [];
  if (signal.aborted) throw abortError();
  const stage = openStage(look);
  try {
    stage.render(<LiveCanvas compiled={compiled} headingLevel={2} picture />);
    await laidOut(stage.host, signal);
    await frame();
    await frame();
    await document.fonts?.ready;
    if (signal.aborted) throw abortError();
    const entries = select(stage.frameRegistry.entries());
    const reports = await drawEngineFrames(entries, {
      density: look.density,
      signal,
      onFrame,
    });
    return entries.map((entry, index) => ({
      entry,
      report: reports[index] ?? { style: entry.display.style, state: "failed" },
    }));
  } finally {
    stage.close();
  }
}

async function drawPicture(
  inputs: ReturnType<typeof figureInputs>,
  request: FigureRequest & { theme: FigureTheme },
  signal: AbortSignal,
): Promise<FigurePicture> {
  const { visual, step } = inputs;
  const fitted = regionFit(inputs.compiled, request.fit);
  const compiled = fitted.compiled;
  if (signal.aborted) throw abortError();
  const flow: { current: ReactFlowInstance | null } = { current: null };
  const stage = openStage(request);
  const { host, frameRegistry } = stage;
  try {
    stage.render(
      <>
        <FlowProbe into={flow} />
        {visual ? (
          <VisualLiveCanvas
            ast={visual.ast}
            sources={visual.sources}
            headingLevel={2}
          />
        ) : (
          <LiveCanvas
            compiled={compiled}
            headingLevel={2}
            picture
            {...(step ? { storyStep: step } : {})}
          />
        )}
      </>,
    );
    const canvas = await laidOut(
      host,
      signal,
      visual ? "visual-live-canvas" : "live-canvas",
    );
    // The fit and the edge paths land in the frames after the layout.
    await frame();
    await frame();
    await document.fonts?.ready;
    if (signal.aborted) throw abortError();
    const frames = await drawEngineFrames(frameRegistry.entries(), {
      density: request.density ?? 1,
      signal,
    });
    const reported = frames.length ? { frames } : {};
    if (step) {
      const crop = flow.current ? stepCrop(step, flow.current, canvas) : null;
      if (!crop)
        throw new FigureDrawError("This story step shows nothing to draw.");
      return {
        ...(await pictureOfCanvas(step.title, {
          canvas,
          kind: diagramKind(compiled.spec),
          crop,
          keepViewState: true,
          ...lookOptions(request.look),
        })),
        ...reported,
      };
    }
    return {
      ...(await pictureOfCanvas(compiled.spec.title ?? undefined, {
        canvas,
        kind: diagramKind(compiled.spec),
        ...lookOptions(request.look),
        ...fitted.options,
      })),
      ...reported,
    };
  } catch (error) {
    if (signal.aborted || error instanceof FigureDrawError) throw error;
    throw new FigureDrawError(
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    stage.close();
  }
}

/**
 * DG-225 D1: the Slides pane of the story editor: the presented slide on the shipped stage
 * (`SlideStage`), fitted into the pane, with previous and next below it. No sorter, no
 * thumbnails: the slide order is the source's.
 *
 * - The deck is compiled from the source the page holds (`compilePresentation`, as a save
 *   checks it) on every change, so the slide shows the next edit at once. Hidden slides stay in
 *   the editor's deck (an author edits them too) and are marked so; they keep no page number.
 * - Each slide shows its last beat: every build visible (P36), nothing waits on a click.
 * - In Edit (`editable`) the renderer marks the nodes the layers edit (`data-editable`), the
 *   slot layer (D2) and the box layer (D3) draw over the slide, fed by the stage's canvas, and
 *   the story panel stands beside it. A reader sees the slide and its navigation only.
 * - This is where both layers mount, so their stacking is one order (`OVERLAY_Z`,
 *   `overlay-order.ts`): a press on a text slot reaches the slot over a fixed template zone; a
 *   box frame over a slot takes the press (drag), and a double-click on it opens the slot under
 *   the pointer for typing (`slotTargetAt`). The slot layer's "All settings" opens a panel tab.
 * - DG-365: in Edit a filmstrip (`filmstrip.tsx`) stands left of the slide, an Insert menu and
 *   Undo / Redo above it; every change here is one step of the story's one history
 *   (`story-history.ts`, Cmd+Z / Shift+Cmd+Z while focus is not in a field of its own).
 * - The Validation tab lists the story's problems (`editorDiagnostics`, D4): the last save's
 *   (`saved`) merged with the client compile of the current source on the template's contract,
 *   counted on the tab. Choosing one reveals its line (`onRevealLine`).
 * - The presented slide is the story's (`store.ts`): a view switch, or a slide edited away from
 *   its place, finds it again by id.
 * - DG-368: in Edit a beat scrubber under the slide shows it at any beat (the opening, each
 *   step); it follows the last beat until the author moves it, and starts there again on
 *   another slide. The Build toggle turns on Build mode: the build layer (`build-layer.tsx`,
 *   click targets and numbered badges) replaces the slot and box layers, and the build list
 *   (`build-panel.tsx`) replaces the slide panel. Every Build mode action is one
 *   `setBuildOrder` / `setBuild` run (`build-mode.ts`), one undo step.
 * - DG-381: in Edit, Page Down and Page Up, Home and End, and the arrows while nothing on the
 *   slide is selected change scene (`scene-keys.ts`); a selected box keeps its arrows, a field
 *   keeps every key.
 */
import { Badge, Button, Slider } from "@elabs-ai/components-ui";
import {
  ChevronLeft,
  ChevronRight,
  ListOrdered,
  PanelRight,
  Redo2,
  Undo2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  compilePresentation,
  type PresentationCompilation,
  type PresentationTreeNode,
} from "../../server/managed/story-compile.mjs";
import {
  COMMENT_ACTION_LABELS,
  setCommentMode,
} from "../comments/comment-mode";
import {
  SlideComments,
  StoryCommentMenu,
  editsText,
  isMenuKey,
  slideTargetAt,
  storyTarget,
  useStoryCommentActions,
  useThreadPlace,
} from "../comments/story-comments";
import { closeCoveringPanels } from "../comments/phone-panels";
import { slideElementIds } from "../comments/story-anchors";
import { useComments } from "../comments/use-comments";
import type { PointMenuHandle } from "../interaction/context-menu-entries";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import { carrySlideColours } from "../../server/managed/story-html.mjs";
import { slideIconRefs } from "../../server/managed/story-render.mjs";
import { templatePreviewResolve } from "../managed/template-preview-model";
import { baseLineIconText, storyIconText } from "../managed/story-icon-text";
import { WithTooltip } from "../shell/with-tooltip";
import type { DrawSlideEmbeds } from "../story-player/page/scene-sources";
import { clampBeat, slideBeats } from "../story-player/slide/slide-steps";
import { deckSlides, type DeckSlide } from "../story-player/slide/slide-deck";
import {
  SlideStage,
  canvasOf,
  slideTitle,
} from "../story-player/slide/slide-view";
import { BoxLayer } from "./box-layer";
import { BuildLayer } from "./build-layer";
import {
  buildBadges,
  buildModel,
  designMotion,
  togglePlan,
  type BuildPlan,
} from "./build-mode";
import { BuildPanel } from "./build-panel";
import { applyEditorOperations } from "./slide-actions";
import { Filmstrip } from "./filmstrip";
import { InsertMenu, type FindAssets } from "./insert-menu";
import { sceneKeyTarget } from "./scene-keys";
import { createSceneWheel } from "./scene-wheel";
import { markStoryStep, useStoryHistory } from "./story-history";
import { editorDiagnostics, type ValidationSources } from "./validation-model";
import { SlotLayer } from "./slot-layer";
import {
  storyEditorActions,
  useStoryState,
  type PresentedSlide,
} from "./store";
import { STORY_PANEL_TOGGLE_SLOT, StoryPanel } from "./story-panel";
import type { StoryTemplate } from "./template-load";
import type {
  EditorDiagnostic,
  SlideAnnotate,
  SlideEditingProps,
  SourceEdit,
} from "./types";

export const SLIDES_PANE_LABELS = {
  region: "Slides",
  previous: "Previous slide",
  next: "Next slide",
  position: (at: number, of: number) => `${at} / ${of}`,
  positionName: (at: number, of: number) => `Slide ${at} of ${of}`,
  hidden: "Hidden",
  hiddenName: "Hidden from the presentation",
  panel: "Slide panel",
  empty: "This story has no slides yet.",
  undo: "Undo",
  redo: "Redo",
  build: "Build",
  buildName: "Build mode: what appears, in which order and how",
  beat: "Beat",
  opening: "Opening",
  beatAt: (beat: number, last: number) =>
    beat === 0 ? "Opening" : `Step ${beat} of ${last}`,
} as const;

/** The editor's deck of a story: every slide, hidden ones included and marked. */
export interface EditorDeck {
  compilation: PresentationCompilation;
  deck: DeckSlide[];
  /** The source indexes of the slides a presentation skips (`hidden=true`). */
  hidden: ReadonlySet<number>;
}

export function editorDeck(
  source: string,
  template: Pick<StoryTemplate, "manifest" | "contract" | "defaulted">,
): EditorDeck {
  const compilation = compilePresentation(source, template.contract, null, {
    purpose: "save",
    defaultTemplate: template.defaulted === true,
  });
  const hidden = new Set<number>();
  const slides = compilation.tree.slides.map((slide, index) => {
    if (slide.hidden !== true) return slide;
    hidden.add(index);
    // Shown in the editor; numbered as the presentation numbers it (not at all).
    return carrySlideColours(slide, {
      ...slide,
      hidden: false,
      uncounted: true,
    });
  });
  return {
    compilation,
    deck: deckSlides({ slides }, template.manifest),
    hidden,
  };
}

/** The deck position of the presented slide: by id, else its last place, clamped. */
export function presentedPosition(
  deck: readonly DeckSlide[],
  presented: PresentedSlide,
): number {
  if (!deck.length) return 0;
  if (presented.slideId) {
    const found = deck.findIndex((d) => d.id === presented.slideId);
    if (found >= 0) return found;
  }
  return Math.min(Math.max(presented.index, 0), deck.length - 1);
}

const NO_PROBLEMS: readonly EditorDiagnostic[] = [];

/** The text-slot target (slot layer) at a screen point, under whatever covers it there. */
export function slotTargetAt(x: number, y: number): HTMLElement | null {
  for (const element of document.elementsFromPoint(x, y))
    if (
      element instanceof HTMLElement &&
      element.hasAttribute("data-slot-target")
    )
      return element;
  return null;
}

/** The stage's overlay: the editor's layers, then the comments' (DG-229) over them. */
function withLayer(
  editor: ReactNode | undefined,
  comments: ReactNode | null,
): ReactNode | undefined {
  if (!comments) return editor;
  return (
    <>
      {editor}
      {comments}
    </>
  );
}

/** The node marks the editing layers find their targets by. */
const editingAnnotate: SlideAnnotate = (node: PresentationTreeNode) => {
  if (node.type === "heading" && (node.depth === 1 || node.depth === 2))
    return { "data-editable": "slot" };
  if (node.type === "box") return { "data-editable": "box" };
  if (node.type === "embed") return { "data-editable": "embed" };
  return null;
};

/**
 * Icons read once per page from the catalog's files, shared between stories. A base line icon
 * has no file: its text is built for the design shown (DG-357, `baseLineIconText`).
 */
const iconCache = new Map<string, string | null>();

/** A slide icon's SVG text under `manifest`, as the slide renderer asks for it. */
export const slideIconText = (ref: string, manifest: TemplateManifest) =>
  baseLineIconText(ref, manifest) ?? iconCache.get(ref) ?? null;

export function useIcons(
  compilation: PresentationCompilation,
  manifest: TemplateManifest,
): number {
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    // DG-418: free-HTML icon spans too, or they draw as missing.
    const refs = new Set(
      slideIconRefs(compilation.tree).filter(
        (ref) => !iconCache.has(ref) && !baseLineIconText(ref, manifest),
      ),
    );
    if (!refs.size) return;
    let live = true;
    void Promise.all(
      [...refs].map(async (ref) => {
        iconCache.set(
          ref,
          await storyIconText(ref, manifest, async (url) => {
            const response = await fetch(url).catch(() => null);
            return response?.ok
              ? await response.text().catch(() => null)
              : null;
          }),
        );
      }),
    ).then(() => {
      if (live) setLoaded((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [compilation, manifest]);
  return loaded;
}

export interface SlidesPaneProps {
  /** The story's page path (its state in `store.ts`). */
  path: string;
  source: string;
  onSourceEdit: SourceEdit;
  template: StoryTemplate;
  /** Edit: the layers, the node marks and the story panel; otherwise the slide alone. */
  editable: boolean;
  /**
   * The last save's diagnostics and the text they point into (the head revision); null or absent
   * before a save. The Validation tab merges them with the client compile (`editorDiagnostics`).
   */
  saved?: ValidationSources["saved"];
  /** Reveals a 1-based source line (the Validation tab's chosen entry); absent: nothing to reveal. */
  onRevealLine?: (line: number) => void;
  /** A phone: the panel opens over the slide. */
  phone: boolean;
  drawEmbeds?: DrawSlideEmbeds;
  /** A static waiting screen has no presenter notes. */
  hideNotes?: boolean;
  /** A nested editor must not publish its canvas into the surrounding story. */
  isolatedStage?: boolean;
  /** Lists the pictures and diagrams the Insert menu offers; absent, the author types a reference. */
  findAssets?: FindAssets;
  /** The filmstrip; off for a one-slide document (the waiting screen). */
  filmstrip?: boolean;
}

export function SlidesPane({
  path,
  source,
  onSourceEdit,
  template,
  editable,
  saved = null,
  onRevealLine,
  phone,
  drawEmbeds,
  hideNotes = false,
  isolatedStage = false,
  findAssets,
  filmstrip = true,
}: SlidesPaneProps) {
  // Every change made here is one step of the story's one history (story-history.ts); an undo
  // writes back through the same text store, so Story and Source see it too.
  const edit = useCallback<SourceEdit>(
    (next) => {
      markStoryStep(path);
      onSourceEdit(next);
    },
    [path, onSourceEdit],
  );
  const history = useStoryHistory(
    path,
    source,
    onSourceEdit,
    // A nested editor (the waiting screen) leaves the keys to the story around it.
    editable && !isolatedStage,
  );
  const [pictureFor, setPictureFor] = useState<string | null>(null);
  const [buildMode, setBuildMode] = useState(false);
  const [buildRefusal, setBuildRefusal] = useState<string | null>(null);
  // The beat the author scrubbed to, on the slide it was chosen on; otherwise the last beat.
  const [scrub, setScrub] = useState<{
    slideId: string | null;
    beat: number;
  } | null>(null);
  const { manifest, contract, defaulted } = template;
  const { compilation, deck, hidden } = useMemo(
    () => editorDeck(source, template),
    [source, template],
  );
  const iconsLoaded = useIcons(compilation, manifest);
  // Only an author's panel lists them; a reader's view computes nothing.
  const diagnostics = useMemo(
    () =>
      editable
        ? editorDiagnostics({ source, saved, contract, defaulted })
        : NO_PROBLEMS,
    [editable, source, saved, contract, defaulted],
  );
  const story = useStoryState(path);
  // DG-229: the story's comments, where they are bound (never in a nested editor's stage).
  const commentsOn = useComments((s) => s.host !== null) && !isolatedStage;
  useStoryCommentActions();
  // DG-229 slice 3: a thread opened in the panel presents its slide.
  useThreadPlace(source, (place) => {
    if (!commentsOn || place.slideId === null) return;
    const index = deck.findIndex((slide) => slide.id === place.slideId);
    if (index >= 0)
      storyEditorActions.present(path, { slideId: place.slideId, index });
  });
  const slideMenu = useRef<PointMenuHandle>(null);
  const knownIds = useMemo(
    () => (commentsOn ? slideElementIds(source) : null),
    [commentsOn, source],
  );
  const [stage, setStage] = useState<{
    canvas: HTMLElement | null;
    scale: number;
  }>({ canvas: null, scale: 1 });
  const position = presentedPosition(deck, story.presented);
  const shown = deck[position];
  const node = shown?.slide;
  const contentTheme = template.contentTheme;
  type Drawn = Awaited<ReturnType<DrawSlideEmbeds>>;
  const [drawn, setDrawn] = useState<{
    node: PresentationTreeNode;
    drawer: DrawSlideEmbeds;
    contentTheme: typeof contentTheme;
    result: Drawn;
  } | null>(null);
  useEffect(() => {
    if (!node || !drawEmbeds) return;
    const abort = new AbortController();
    let held: Drawn | null = null;
    void drawEmbeds([node], abort.signal, contentTheme)
      .then((result) => {
        if (abort.signal.aborted) result.release();
        else {
          held = result;
          setDrawn({ node, drawer: drawEmbeds, contentTheme, result });
        }
      })
      .catch(() => {
        // A refused or failed embed keeps the neutral placeholder.
      });
    return () => {
      abort.abort();
      held?.release();
    };
  }, [node, drawEmbeds, contentTheme]);
  const embeds =
    drawn &&
    drawn.node === node &&
    drawn.drawer === drawEmbeds &&
    drawn.contentTheme === contentTheme
      ? drawn.result
      : null;
  const stageDeck = useMemo(
    () =>
      embeds?.storySteps
        ? deck.map((entry) =>
            entry.slide === node
              ? {
                  ...entry,
                  beats: slideBeats(entry.slide, {
                    storySteps: embeds.storySteps,
                  }),
                }
              : entry,
          )
        : deck,
    [deck, node, embeds],
  );
  // The store follows the slide actually shown (a slide gone, a first draw with no choice yet);
  // settling is not the author's choice, so the source cursor stays where it is.
  useEffect(() => {
    if (!shown) return;
    if (
      story.presented.slideId !== shown.id ||
      story.presented.index !== position
    )
      storyEditorActions.present(
        path,
        { slideId: shown.id, index: position },
        "source",
      );
  }, [path, shown, position, story.presented]);
  const go = (to: number) => {
    const next = deck[to];
    if (next) storyEditorActions.present(path, { slideId: next.id, index: to });
  };
  // DG-381: Page Down and Page Up, Home and End, and the arrows while nothing on the slide is
  // selected change scene (`scene-keys.ts`). Only an author's pane, and not a nested one (the
  // waiting screen leaves the keys to the story around it).
  const sceneKeys = useRef({ deck, position, selected: false, path });
  sceneKeys.current = {
    deck,
    position,
    selected: !!story.selection?.nodeId,
    path,
  };
  // The wheel over the stage changes scene too, one scene per gesture (`scene-wheel.ts`).
  const stageRef = useRef<HTMLDivElement>(null);
  const keysOn = editable && !isolatedStage;
  // The stage appears only once the deck shows a slide: the wheel listener follows it.
  const staged = !!shown;
  useEffect(() => {
    if (!keysOn) return;
    const move = (event: Event, to: number | null) => {
      if (to === null) return;
      event.preventDefault();
      const { deck, position, path } = sceneKeys.current;
      const next = deck[to];
      if (to !== position && next)
        storyEditorActions.present(path, { slideId: next.id, index: to });
    };
    const state = () => {
      const { deck, position, selected } = sceneKeys.current;
      return { position, count: deck.length, selected };
    };
    const onKey = (event: KeyboardEvent) =>
      move(event, sceneKeyTarget(event, state()));
    const wheelTarget = createSceneWheel();
    const onWheel = (event: WheelEvent) =>
      move(event, wheelTarget(event, state()));
    const stage = stageRef.current;
    window.addEventListener("keydown", onKey);
    // Not passive: a wheel the pane takes must not also reach the page.
    stage?.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKey);
      stage?.removeEventListener("wheel", onWheel);
    };
  }, [keysOn, staged]);
  const options = useMemo(
    () => ({
      resolve: (ref: string) => templatePreviewResolve(ref, contentTheme),
      icon: (ref: string) => slideIconText(ref, manifest),
      ...(embeds ? { embed: embeds.embed } : {}),
      ...(editable ? { annotate: editingAnnotate } : {}),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- iconsLoaded: the cache grew
    [editable, iconsLoaded, embeds, manifest, contentTheme],
  );
  const { width, height } = canvasOf(manifest);
  const motion = useMemo(() => designMotion(manifest), [manifest]);
  const build = useMemo(() => (node ? buildModel(node) : null), [node]);
  const badges = useMemo(
    () => (build ? buildBadges(build) : new Map<string, number>()),
    [build],
  );
  const buildLabels = useMemo(
    () => new Map((build?.elements ?? []).map((e) => [e.id, e.label])),
    [build],
  );
  const filmstripSlides = useMemo(
    () =>
      deck.flatMap((d) =>
        d.id
          ? [
              {
                id: d.id,
                title: slideTitle(d.slide),
                layout:
                  compilation.slides.find((s) => s.index === d.index)?.layout ??
                  null,
              },
            ]
          : [],
      ),
    [deck, compilation],
  );
  const layoutIds = useMemo(
    () => (contract.layouts ?? []).map((l) => l.id),
    [contract],
  );
  if (!shown)
    return (
      <div
        data-slot="story-slides"
        className="grid h-full place-items-center p-6 text-body text-muted-foreground"
      >
        {SLIDES_PANE_LABELS.empty}
      </div>
    );
  const slideId = shown.id;
  const beats = stageDeck[position]!.beats;
  const lastBeat = Math.max(0, beats - 1);
  const beat =
    scrub && scrub.slideId === slideId
      ? clampBeat(scrub.beat, beats)
      : lastBeat;
  const building = buildMode && editable && !!slideId && !!build;
  const runPlan = (plan: BuildPlan) => {
    if (!plan.ok) {
      setBuildRefusal(plan.message);
      return;
    }
    if (!plan.operations.length) return;
    const result = applyEditorOperations(source, plan.operations);
    if (!result.ok) {
      setBuildRefusal(result.message);
      return;
    }
    setBuildRefusal(null);
    if (result.text !== source) edit(result.text);
  };
  const editing: SlideEditingProps | null =
    editable && slideId
      ? {
          source,
          onSourceEdit: edit,
          canvas: stage.canvas,
          scale: stage.scale,
          slideId,
          manifest,
          selection: story.selection,
          onSelectionChange: (next) => storyEditorActions.select(path, next),
          editable,
        }
      : null;
  const slideLabel =
    slideTitle(shown.slide) ?? COMMENT_ACTION_LABELS.slideLabel(position);
  const selectedHere =
    story.selection?.slideId === slideId ? story.selection.nodeId : null;
  const commentLayer =
    commentsOn && slideId ? (
      <SlideComments
        slideId={slideId}
        slideLabel={slideLabel}
        canvas={stage.canvas}
        known={knownIds}
        selected={selectedHere}
        revision={`${beat}:${source.length}`}
      />
    ) : null;
  // The menu of a place on the slide: the element there, else the slide (DG-229).
  const openSlideMenu = (
    at: { x: number; y: number },
    useSelection: boolean,
  ) => {
    if (!slideId) return false;
    const picked = useSelection
      ? slideTargetAt(stage.canvas, slideId, slideLabel, knownIds, null)
      : slideTargetAt(stage.canvas, slideId, slideLabel, knownIds, at);
    const anchor =
      useSelection && selectedHere && knownIds?.has(selectedHere)
        ? { kind: "element" as const, elementId: selectedHere }
        : picked.anchor;
    return (
      slideMenu.current?.openAt(
        storyTarget(
          anchor?.kind === "element" ? "story-element" : "story-slide",
          anchor,
          anchor?.kind === "element" && useSelection
            ? anchor.elementId
            : picked.label,
          () => setCommentMode(true),
        ),
        at.x,
        at.y,
      ) ?? false
    );
  };
  const isHidden = hidden.has(shown.index);
  const panelOpen = story.panelOpen ?? !phone;
  const entry = compilation.slides.find((s) => s.index === shown.index);
  const at = position + 1;
  const stageStyle: CSSProperties = {
    width: `min(100cqw, calc(100cqh * ${width} / ${height}))`,
  };
  return (
    <section
      data-slot="story-slides"
      data-slide-id={slideId ?? undefined}
      data-editable={editable || undefined}
      aria-label={SLIDES_PANE_LABELS.region}
      className={
        editing && (filmstrip || building) && phone
          ? "relative flex h-full min-h-0 w-full min-w-0 flex-col"
          : "relative flex h-full min-h-0 w-full min-w-0"
      }
    >
      {editing && filmstrip ? (
        <Filmstrip
          source={source}
          onSourceEdit={edit}
          slides={filmstripSlides}
          layouts={layoutIds}
          presented={slideId}
          onPresent={(id) => {
            const to = deck.findIndex((d) => d.id === id);
            if (to >= 0) go(to);
          }}
          phone={phone}
        />
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {editing && slideId ? (
          <div
            data-slot="story-slide-toolbar"
            className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2"
          >
            <InsertMenu
              source={source}
              onSourceEdit={edit}
              slideId={slideId}
              manifest={manifest}
              layout={entry?.layout ?? ""}
              selection={story.selection}
              findAssets={findAssets}
              pictureFor={pictureFor}
              onPictureHandled={() => setPictureFor(null)}
            />
            <WithTooltip label={SLIDES_PANE_LABELS.buildName}>
              <Button
                variant={building ? "secondary" : "ghost"}
                size="sm"
                data-slot="story-build-toggle"
                aria-pressed={building}
                onClick={() => {
                  setBuildRefusal(null);
                  setBuildMode((on) => !on);
                }}
              >
                <ListOrdered aria-hidden="true" />
                {SLIDES_PANE_LABELS.build}
              </Button>
            </WithTooltip>
            <div className="ms-auto flex items-center gap-1">
              <WithTooltip label={SLIDES_PANE_LABELS.undo}>
                <Button
                  variant="ghost"
                  size="icon"
                  data-slot="story-undo"
                  aria-label={SLIDES_PANE_LABELS.undo}
                  disabled={!history.canUndo}
                  onClick={history.undo}
                >
                  <Undo2 aria-hidden="true" />
                </Button>
              </WithTooltip>
              <WithTooltip label={SLIDES_PANE_LABELS.redo}>
                <Button
                  variant="ghost"
                  size="icon"
                  data-slot="story-redo"
                  aria-label={SLIDES_PANE_LABELS.redo}
                  disabled={!history.canRedo}
                  onClick={history.redo}
                >
                  <Redo2 aria-hidden="true" />
                </Button>
              </WithTooltip>
            </div>
          </div>
        ) : null}
        <div
          ref={stageRef}
          data-slot="story-slide-stage"
          className="grid min-h-0 flex-1 place-items-center overflow-hidden p-4"
          style={{ containerType: "size" }}
          onContextMenu={
            commentLayer
              ? (event) => {
                  if (editsText(event.target)) return;
                  if (
                    openSlideMenu({ x: event.clientX, y: event.clientY }, false)
                  )
                    event.preventDefault();
                }
              : undefined
          }
          onKeyDown={
            commentLayer
              ? (event) => {
                  if (!isMenuKey(event) || editsText(event.target)) return;
                  const box = (event.target as Element).getBoundingClientRect();
                  if (openSlideMenu({ x: box.left + 8, y: box.top + 8 }, true))
                    event.preventDefault();
                }
              : undefined
          }
        >
          <SlideStage
            deck={stageDeck}
            manifest={manifest}
            index={position}
            beat={beat}
            mode="render"
            contentTheme={template.contentTheme}
            options={options}
            onCanvas={
              editing || commentLayer
                ? (canvas, scale) => {
                    setStage((current) =>
                      current.canvas === canvas && current.scale === scale
                        ? current
                        : { canvas, scale },
                    );
                    if (editing && !isolatedStage)
                      storyEditorActions.setStage(canvas, scale);
                  }
                : undefined
            }
            overlay={withLayer(
              editing && building ? (
                <BuildLayer
                  canvas={stage.canvas}
                  scale={stage.scale}
                  editable={editable}
                  badges={badges}
                  labels={buildLabels}
                  revision={`${beat}:${source.length}`}
                  onToggle={(id) => runPlan(togglePlan(build!, slideId!, id))}
                />
              ) : editing ? (
                <>
                  <SlotLayer
                    {...editing}
                    focusedSlot={story.focusedSlot}
                    onFocusedSlotChange={(slot) =>
                      storyEditorActions.setFocusedSlot(path, slot)
                    }
                    onOpenPanel={(tab) => {
                      // The panel may be open already, under what covers the page.
                      if (phone) closeCoveringPanels();
                      storyEditorActions.setPanelTab(path, tab);
                    }}
                    onRequestPicture={setPictureFor}
                  />
                  <BoxLayer
                    {...editing}
                    onFrameDoubleClick={(x, y) => slotTargetAt(x, y)?.click()}
                  />
                </>
              ) : undefined,
              commentLayer,
            )}
            style={stageStyle}
          />
        </div>
        {/* Outside the stage: the menu opens on its own point, not a right-click on the slide. */}
        {commentLayer ? <StoryCommentMenu handle={slideMenu} /> : null}
        {editing && beats > 1 ? (
          <div
            data-slot="story-beat-scrubber"
            data-beat={beat}
            className="flex shrink-0 items-center gap-3 border-t px-4 py-2"
          >
            <span className="shrink-0 text-meta text-muted-foreground">
              {SLIDES_PANE_LABELS.beat}
            </span>
            <Slider
              aria-label={SLIDES_PANE_LABELS.beat}
              aria-valuetext={SLIDES_PANE_LABELS.beatAt(beat, lastBeat)}
              min={0}
              max={lastBeat}
              step={1}
              value={[beat]}
              onValueChange={([value]) =>
                setScrub({ slideId: slideId ?? null, beat: value ?? lastBeat })
              }
              className="min-w-0 flex-1"
            />
            <span
              data-slot="story-beat-position"
              className="min-w-24 shrink-0 text-end text-meta tabular-nums"
            >
              {SLIDES_PANE_LABELS.beatAt(beat, lastBeat)}
            </span>
          </div>
        ) : null}
        <nav
          data-slot="story-slide-nav"
          aria-label={SLIDES_PANE_LABELS.region}
          className="flex shrink-0 items-center justify-center gap-2 border-t px-3 py-2"
        >
          <WithTooltip label={SLIDES_PANE_LABELS.previous}>
            <Button
              variant="ghost"
              size="icon"
              data-slot="story-slide-previous"
              disabled={position === 0}
              onClick={() => go(position - 1)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
          </WithTooltip>
          <span
            data-slot="story-slide-position"
            aria-label={SLIDES_PANE_LABELS.positionName(at, deck.length)}
            aria-live="polite"
            className="min-w-16 text-center text-meta tabular-nums"
          >
            {SLIDES_PANE_LABELS.position(at, deck.length)}
          </span>
          <WithTooltip label={SLIDES_PANE_LABELS.next}>
            <Button
              variant="ghost"
              size="icon"
              data-slot="story-slide-next"
              disabled={position === deck.length - 1}
              onClick={() => go(position + 1)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </WithTooltip>
          {isHidden ? (
            <Badge
              variant="outline"
              data-slot="story-slide-hidden"
              title={SLIDES_PANE_LABELS.hiddenName}
            >
              {SLIDES_PANE_LABELS.hidden}
            </Badge>
          ) : null}
          {editing && !building ? (
            <WithTooltip label={SLIDES_PANE_LABELS.panel}>
              <Button
                variant="ghost"
                size="icon"
                className="ms-auto"
                data-slot={STORY_PANEL_TOGGLE_SLOT}
                aria-pressed={panelOpen}
                onClick={() =>
                  storyEditorActions.setPanelOpen(path, !panelOpen)
                }
              >
                <PanelRight aria-hidden="true" />
              </Button>
            </WithTooltip>
          ) : null}
        </nav>
      </div>
      {editing && building ? (
        <BuildPanel
          model={build!}
          motion={motion}
          slideId={slideId!}
          onPlan={runPlan}
          refusal={buildRefusal}
          phone={phone}
        />
      ) : editing ? (
        <StoryPanel
          {...editing}
          path={path}
          title={
            slideTitle(shown.slide) ??
            SLIDES_PANE_LABELS.positionName(at, deck.length)
          }
          layout={entry?.layout ?? ""}
          contract={contract}
          diagnostics={diagnostics}
          onRevealLine={onRevealLine}
          overlay={phone}
          hideNotes={hideNotes}
        />
      ) : null}
    </section>
  );
}

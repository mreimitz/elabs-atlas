/**
 * DG-138 step 4: a `::story` embed drawn as story figures.
 *
 * - `::story{ref step=<id>}`: the step's figure (`render-figure.tsx` with `step`: the step lit,
 *   the rest dimmed, its callout pins, cropped to the story camera's frame), followed by the
 *   step's title (the caption: `::story` has no `caption` or `lens`), its text as safe Markdown
 *   (`StoryMarkdown`, as the story bar shows it: raw HTML stays text) and its callouts by letter,
 *   with "Open in Atlas" opening the diagram at that step (`#m/doc/<id>&step=n`, 1-based, the
 *   technical lens: the story's own lens).
 * - `::story{ref}`: a chapter, one such figure per step in story order, each drawn lazily on its
 *   own as it nears the viewport (the renderer's cache and one-at-a-time queue apply per step).
 *   A step written without an id is drawn by its position.
 *
 * The part's story is read first (lazily, compiled without layout); until then, and when the
 * diagram has no story, the step is not in it, or the part cannot be read, the embed's status
 * placeholder stands in place, with a short note for the last three. Published, draft and
 * withdrawn parts draw (draft and withdrawn keep their wording); every other status never gets
 * here (`document-embed.tsx`). The drawn figures sit in the same named group as the placeholder
 * (`data-slot="document-embed"`). The story store is never read or written.
 *
 * DG-138 step 7: a `:::story` override's body is shown in place of the source text it replaces:
 * the chapter's title for a whole story, the step's text for `:::story{step}`.
 *
 * DG-177: the reference's own title and description stand above it and its `caption` below it
 * (`reference-text.tsx`); `width`, `align` and `frame` frame it as a picture is framed; the
 * step's drawing has the clean look unless `background` or `dots` is written. "Open in Atlas" is
 * the step's hover card, on screen only (a link into the app means nothing on paper).
 *
 * DG-252 (contract P7): a chapter standing in a gallery is one gallery tile per step, labelled by
 * the step's title, instead of the chapter's list; its steps open in the gallery's sequence.
 */
import { useId, useMemo, useRef, type ReactNode } from "react";
import { Badge, Text, cn } from "@elabs-ai/components-ui";
import { SurfaceLink } from "../../interaction/surface-link";
import { toHash } from "../../routes/use-hash";
import { managedPath } from "../../state/managed-path";
import { calloutLetter } from "../../story/callout-letter";
import { StoryMarkdown } from "../../story/story-markdown";
import {
  CLEAN_LOOK,
  embedDataProps,
  type EmbedEntry,
  type FigureLook,
} from "../document-embeds";
import { UpdatedMarker } from "../reader-marks-view";
import { GalleryTile, useGalleryItem } from "../blocks/gallery-block";
import { useFigureDisplay } from "./figure-display";
import { cardFrameProps, frameStyles, framingOf } from "./framing";
import {
  REFERENCE_GROUP,
  ReferenceDetails,
  ReferenceFooter,
  ReferenceHeading,
} from "./reference-text";
import {
  DOCUMENT_EMBED_LABELS as L,
  EmbedPlaceholder,
  FIGURE_LABELS,
  NotedPlaceholder,
  embedLabel,
} from "./embed-placeholder";
import {
  FIGURE_ROOT_CLASS,
  FigureExpandControl,
  figureRootProps,
  useWebFigureHost,
  useWebFigures,
  type FigureSlide,
  type WebFigure,
} from "./figure-lightbox";
import {
  useFigure,
  useFigureStory,
  type FigurePart,
  type FigureRequest,
  type FigureStoryStep,
} from "./render-figure";
import { authorSized, useWebBlock } from "../document-web/web-block-context";
import {
  figureSizeKey,
  rememberedFigureSize,
} from "../document-web/figure-size-memory";
import { useRememberedBox } from "../document-web/remembered-box";
import { figureMarks, useFigureNumber } from "../document-web/figure-numbers";
import type { NumberedItem } from "../document-web/figure-rules";
import {
  WebFigureCaption,
  WebFigureExpand,
  WebFigureFrame,
  WebFigurePlaceholder,
  WebFigureProvenance,
  figureStatus,
  pictureBox,
  reservedBox,
  useFigureBox,
} from "./web-figure-frame";

export const STORY_FIGURE_LABELS = {
  noStory: "This diagram has no story.",
  noStep: "This step is not in the diagram's story.",
  couldNotRead: "This story could not be shown here.",
  stepCouldNotDraw: "This step could not be drawn here.",
} as const;

/**
 * The most height a figure keeps for itself while it is drawn, in CSS pixels (the Pages view and
 * the PDF; the Web presentation keeps the reserved box, `reservedBox`).
 */
const RESERVED_HEIGHT = 240;

/** The hosted route that opens the diagram at story step `number` (1-based). */
export function storyStepHref(documentId: string, number: number): string {
  return toHash({ kind: "doc", path: managedPath(documentId), step: number });
}

function statusWording(entry: EmbedEntry): string | null {
  return entry.state === "draft"
    ? L.draft
    : entry.state === "withdrawn"
      ? L.withdrawn
      : null;
}

export function StoryFigure({
  entry,
  override,
  sizeRef,
}: {
  entry: EmbedEntry;
  /** Step 7: an override's body: the chapter's title, or the one step's text. */
  override?: ReactNode;
  /**
   * DG-374: the reference as the directive writes it: the key of the story's remembered box,
   * known before the references answer.
   */
  sizeRef?: string;
}) {
  const target = useRef<HTMLDivElement>(null);
  const web = useWebFigureHost();
  const state = useFigureStory(entry.part ?? null, target, undefined, web);
  const wanted = entry.attributes?.step;
  const part = entry.part;
  const story = state.status === "ready" ? state.story : null;
  const shown = useMemo(
    () =>
      !story
        ? []
        : wanted === undefined
          ? story.steps
          : story.steps.filter((step) => step.id === wanted),
    [story, wanted],
  );
  const pending = state.status === "waiting" || state.status === "loading";
  const attributes = entry.attributes;
  const look = attributes?.look ?? CLEAN_LOOK;
  // DG-251: each step is a figure of the Web presentation; a chapter's open as one sequence.
  const slides = useMemo<FigureSlide[] | null>(
    () =>
      !part
        ? []
        : pending
          ? null
          : shown.map((step) => ({
              title: step.title,
              caption: attributes?.caption,
              provenance: entry.target?.title ?? story?.title,
              href: storyStepHref(part.documentId, step.number),
              picture: {
                kind: "figure",
                request: stepRequest(part, step, look),
                alt: step.title,
              },
            })),
    [pending, part, shown, attributes?.caption, entry.target, story, look],
  );
  const figures = useWebFigures(entry.offset, slides);
  // Owner request 2026-10-19: `details=false` turns each step's hover card off.
  const details = attributes?.details !== false;
  const framing = framingOf(attributes ?? {});
  const gallery = useGalleryItem();
  // DG-374: in the Web presentation (a Web block, not on paper, not a gallery's tile) the story
  // takes one number per step and each step is drawn in the Web figure frame.
  const webBlock = useWebBlock();
  const display = useFigureDisplay();
  const paper = display.paper === true;
  const inWeb = webBlock !== null && !paper && gallery === null;
  const unreadable =
    state.status === "failed" ||
    (story !== null && (story.steps.length === 0 || shown.length === 0));
  // DG-374: a story waiting for its references is numbered as the figure it will be.
  const waiting = entry.state === "unresolved";
  const item: NumberedItem | null =
    inWeb && (part || waiting) && !unreadable
      ? {
          directive: "story",
          steps: wanted === undefined ? Math.max(shown.length, 1) : 1,
        }
      : null;
  const number = useFigureNumber(target, item);
  const own = !authorSized(attributes ?? {});
  // DG-374: the key of the chapter's remembered box (its steps, their text and callouts), the
  // same before and after the references answer.
  const chapterKey = inWeb
    ? figureSizeKey({
        ref: sizeRef,
        publicationId: part?.publicationId,
        revisionId: part?.revisionId,
        lens: "technical",
        step: wanted === undefined ? "story" : `story:${wanted}`,
        audience: display.audience,
      })
    : null;
  // Until the story is read the embed keeps one reserved box, and its block takes its track: on
  // a repeat visit the track of the chapter's remembered box (the one its first step reported),
  // so the chapter is as wide as it was drawn and its remembered height applies.
  const remembered = rememberedFigureSize(chapterKey);
  const box = useFigureBox(target, {
    directive: "story",
    natural: null,
    sizeKey: null,
    // The drawn width as measured may be a fraction above the track's: whole pixels.
    known: remembered
      ? { width: Math.floor(remembered.width), height: remembered.height }
      : null,
    own: inWeb && own && (pending || waiting),
  });
  // DG-374: until the story is read the chapter keeps the whole box it was last drawn at, not one
  // placeholder's: exactly that height, so a placeholder taller than the chapter cannot grow it.
  const chapter = useRememberedBox(
    target,
    chapterKey,
    !story && state.status !== "failed",
    // Its block takes the reserved track only once it is reported: the track's width.
    inWeb && own ? box.room : undefined,
  );
  // DG-252: in a gallery, a chapter's steps are its tiles; until they are read, one tile holds
  // the reserved space or the placeholder.
  if (gallery?.expands && wanted === undefined && story && part && shown.length)
    return (
      <div
        ref={target}
        data-slot="story-figure"
        data-story={state.status}
        className="contents"
      >
        {shown.map((step, k) => (
          <GalleryTile
            key={step.number}
            step={k}
            label={step.title}
            sub={attributes?.caption}
          >
            <StoryStepFigure
              part={part}
              step={step}
              look={look}
              details={details}
              figure={figures?.[k]}
            />
          </GalleryTile>
        ))}
      </div>
    );
  if (inWeb)
    return (
      <div
        ref={target}
        data-slot="story-figure"
        data-story={state.status}
        aria-busy={state.status === "loading" || undefined}
        className="flex min-w-0 flex-col gap-2"
        style={
          chapter ? { height: `${chapter}px`, overflow: "clip" } : undefined
        }
      >
        {state.status === "failed" ? (
          <NotedPlaceholder
            entry={entry}
            note={STORY_FIGURE_LABELS.couldNotRead}
          />
        ) : !story || !part ? (
          <WebStoryPlaceholder
            entry={entry}
            box={box}
            label={number.label}
            busy={pending}
            held={chapter !== null}
          />
        ) : story.steps.length === 0 ? (
          <NotedPlaceholder entry={entry} note={STORY_FIGURE_LABELS.noStory} />
        ) : shown.length === 0 ? (
          <NotedPlaceholder entry={entry} note={STORY_FIGURE_LABELS.noStep} />
        ) : (
          <div
            role="group"
            aria-label={embedLabel(entry)}
            data-slot="document-embed"
            data-state={entry.state}
            {...embedDataProps(entry)}
            className="flex min-w-0 max-w-full flex-col gap-3"
            style={own ? undefined : frameStyles(framing).box}
          >
            {wanted === undefined ? (
              <>
                <ReferenceHeading
                  title={attributes?.title}
                  description={attributes?.description}
                />
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                  <Badge variant="secondary">{L.names.story}</Badge>
                  {override !== undefined ? (
                    <div
                      data-slot="story-figure-title-override"
                      className="flex min-w-0 basis-full flex-col gap-2"
                    >
                      {override}
                    </div>
                  ) : (
                    <Text as="span" className="font-medium break-words">
                      {entry.target?.title ?? story.title ?? ""}
                    </Text>
                  )}
                  <UpdatedMarker documentId={part.documentId} />
                </div>
                <ol
                  data-slot="story-chapter"
                  className="m-0 flex list-none flex-col gap-6 ps-0"
                >
                  {shown.map((step, k) => (
                    <li key={step.number} className="min-w-0">
                      <WebStoryStep
                        entry={entry}
                        part={part}
                        step={step}
                        look={look}
                        own={own}
                        report={k === 0}
                        label={number.each?.[k] ?? number.label}
                        figure={figures?.[k]}
                      />
                    </li>
                  ))}
                </ol>
                <ReferenceFooter>{attributes?.caption || null}</ReferenceFooter>
              </>
            ) : (
              <>
                <ReferenceHeading description={attributes?.description} />
                <WebStoryStep
                  entry={entry}
                  part={part}
                  step={shown[0]!}
                  text={override}
                  look={look}
                  own={own}
                  report
                  label={number.label}
                  caption={attributes?.caption ?? attributes?.title}
                  figure={figures?.[0]}
                >
                  <UpdatedMarker documentId={part.documentId} />
                </WebStoryStep>
              </>
            )}
          </div>
        )}
      </div>
    );
  const drawn = (
    <div
      ref={target}
      data-slot="story-figure"
      data-story={state.status}
      aria-busy={state.status === "loading" || undefined}
      className="flex min-w-0 flex-col gap-2"
      style={pending ? { minHeight: `${RESERVED_HEIGHT}px` } : undefined}
    >
      {state.status === "failed" ? (
        <NotedPlaceholder
          entry={entry}
          note={STORY_FIGURE_LABELS.couldNotRead}
        />
      ) : !story || !part ? (
        <EmbedPlaceholder entry={entry} />
      ) : story.steps.length === 0 ? (
        <NotedPlaceholder entry={entry} note={STORY_FIGURE_LABELS.noStory} />
      ) : shown.length === 0 ? (
        <NotedPlaceholder entry={entry} note={STORY_FIGURE_LABELS.noStep} />
      ) : (
        // The same named group as the placeholder it replaces, so the embed keeps its name,
        // kind and status while it changes from placeholder to figures.
        <figure
          role="group"
          aria-label={embedLabel(entry)}
          data-slot="document-embed"
          data-state={entry.state}
          {...embedDataProps(entry)}
          data-align={framing.align}
          {...cardFrameProps(framing)}
          className={cn(
            "m-0 flex min-w-0 max-w-full flex-col gap-3",
            framing.card && "atlas-card-frame",
          )}
          style={frameStyles(framing).box}
        >
          <ReferenceHeading
            title={attributes?.title}
            description={attributes?.description}
          />
          {wanted === undefined ? (
            <>
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                <Badge variant="secondary">{L.names.story}</Badge>
                {override !== undefined ? (
                  <div
                    data-slot="story-figure-title-override"
                    className="flex min-w-0 basis-full flex-col gap-2"
                  >
                    {override}
                  </div>
                ) : (
                  <Text as="span" className="font-medium break-words">
                    {entry.target?.title ?? story.title ?? ""}
                  </Text>
                )}
                <StatusMarks entry={entry} />
              </div>
              <ol
                data-slot="story-chapter"
                className="m-0 flex list-none flex-col gap-6 ps-0"
              >
                {shown.map((step, k) => (
                  <li key={step.number} className="min-w-0">
                    <StoryStepFigure
                      part={part}
                      step={step}
                      look={look}
                      details={details}
                      figure={figures?.[k]}
                    />
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <StoryStepFigure
              part={part}
              step={shown[0]!}
              text={override}
              look={look}
              details={details}
              figure={figures?.[0]}
            >
              <StatusMarks entry={entry} />
            </StoryStepFigure>
          )}
          <ReferenceFooter>{attributes?.caption || null}</ReferenceFooter>
        </figure>
      )}
    </div>
  );
  return gallery?.expands ? (
    <GalleryTile label={gallery.label} sub={gallery.sub}>
      {drawn}
    </GalleryTile>
  ) : (
    drawn
  );
}

export function StatusMarks({ entry }: { entry: EmbedEntry }) {
  // The author's status wording stays on screen; paper leaves it out (as `diagram-figure.tsx`).
  const paper = useFigureDisplay().paper === true;
  const status = paper ? null : statusWording(entry);
  return (
    <>
      {status ? (
        <Text as="span" className="text-caption text-muted-foreground">
          {status}
        </Text>
      ) : null}
      {entry.target?.changedSinceApproval ? (
        <Badge variant="outline">{L.changedSinceApproval}</Badge>
      ) : null}
      {paper ? null : <UpdatedMarker documentId={entry.part?.documentId} />}
    </>
  );
}

/** The drawing of one step: its camera, dim and callouts, the story's technical lens. */
function stepRequest(
  part: FigurePart,
  step: FigureStoryStep,
  look: FigureLook,
): FigureRequest {
  return { part, lens: "technical", step: step.id ?? step.number, look };
}

/** One step's figure, title, text and callouts; drawn when it nears the viewport. */
export function StoryStepFigure({
  part,
  step,
  text,
  look = CLEAN_LOOK,
  details = true,
  figure,
  children,
}: {
  part: FigurePart;
  step: FigureStoryStep;
  /** DG-251: the step as a figure of the Web presentation (its id and expand control). */
  figure?: WebFigure | null;
  /** Whether the step shows its hover card ("Open in Atlas"); `details=false` turns it off. */
  details?: boolean;
  /** DG-177: the drawing's look; the clean drawing unless the reference writes one. */
  look?: FigureLook;
  /** Step 7: an override's body, drawn in place of the step's text. */
  text?: ReactNode;
  /** Marks shown after the title (the embed's status, for a single step). */
  children?: ReactNode;
}) {
  const target = useRef<HTMLElement>(null);
  const titleId = useId();
  const state = useFigure(stepRequest(part, step, look), target);
  const paper = useFigureDisplay().paper === true;
  const href = storyStepHref(part.documentId, step.number);
  const pending = state.status === "waiting" || state.status === "loading";
  return (
    <figure
      ref={target}
      data-slot="story-figure-step"
      data-figure={state.status}
      data-step={step.number}
      aria-busy={state.status === "loading" || undefined}
      {...figureRootProps(figure)}
      className={cn(
        REFERENCE_GROUP,
        "m-0 flex min-w-0 flex-col items-start gap-2",
        figure && FIGURE_ROOT_CLASS,
      )}
    >
      <FigureExpandControl figure={figure} />
      {state.status === "ready" ? (
        <img
          src={state.figure.url}
          alt={step.title}
          width={state.figure.width}
          height={state.figure.height}
          decoding="async"
          className="block h-auto w-auto max-w-full rounded-md"
        />
      ) : pending ? (
        <div
          aria-hidden="true"
          className="w-full rounded-md border bg-muted"
          style={{ height: `${RESERVED_HEIGHT}px` }}
        />
      ) : (
        <Text as="span" role="note" className="text-caption">
          {state.status === "unsupported"
            ? STORY_FIGURE_LABELS.noStep
            : STORY_FIGURE_LABELS.stepCouldNotDraw}
        </Text>
      )}
      <figcaption className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <Text as="span" id={titleId} className="font-medium break-words">
            {step.title}
          </Text>
          {children}
        </div>
        {text !== undefined ? (
          <div
            data-slot="story-figure-text-override"
            className="flex min-w-0 flex-col gap-2"
          >
            {text}
          </div>
        ) : step.text ? (
          <StoryMarkdown text={step.text} />
        ) : null}
        {step.callouts.length > 0 ? (
          <ol
            data-slot="story-figure-callouts"
            className="m-0 flex list-none flex-col gap-1 ps-0"
          >
            {step.callouts.map((callout, index) => (
              <li key={`${callout.at}:${index}`} className="flex gap-1.5">
                <span aria-hidden="true" className="font-semibold text-primary">
                  {calloutLetter(index)}.
                </span>
                <StoryMarkdown text={callout.text} />
              </li>
            ))}
          </ol>
        ) : null}
      </figcaption>
      {paper || !details ? null : (
        <ReferenceDetails>
          <SurfaceLink href={href} aria-describedby={titleId}>
            {FIGURE_LABELS.openInAtlas}
          </SurfaceLink>
        </ReferenceDetails>
      )}
    </figure>
  );
}

/**
 * DG-374: a story not read yet, in the Web figure frame at its reserved box. DG-378: while the
 * chapter holds its remembered height (`held`, the whole chapter's), the frame takes what the
 * caption line leaves of it instead of its own ratio, so the hold never clips the caption.
 */
function WebStoryPlaceholder({
  entry,
  box,
  label,
  busy,
  held,
}: {
  entry: EmbedEntry;
  box: ReturnType<typeof useFigureBox>;
  label: string | null;
  busy: boolean;
  held: boolean;
}) {
  const fill = held ? "min-h-0 flex-1" : undefined;
  return (
    <div
      role="group"
      aria-label={embedLabel(entry)}
      data-slot="document-embed"
      data-state={entry.state}
      {...embedDataProps(entry)}
      className={cn("min-w-0", held && "flex flex-col", fill)}
    >
      <figure
        data-slot="web-figure"
        {...figureMarks(
          label,
          entry.attributes?.caption ??
            entry.attributes?.title ??
            entry.target?.title,
        )}
        className={cn("m-0 flex min-w-0 flex-col gap-2", fill)}
      >
        <WebFigureFrame
          track={box.track}
          status={figureStatus(entry)}
          className={fill}
        >
          <WebFigurePlaceholder
            style={
              held
                ? {
                    ...reservedBox(box, "story"),
                    aspectRatio: undefined,
                    alignSelf: "stretch",
                  }
                : reservedBox(box, "story")
            }
            title={entry.target?.title}
            kind={L.names.story}
            busy={busy}
          />
        </WebFigureFrame>
        <WebFigureCaption label={label}>
          {entry.attributes?.caption ??
            entry.attributes?.title ??
            entry.target?.title}
        </WebFigureCaption>
      </figure>
    </div>
  );
}

/**
 * DG-374: one step in the Web figure frame: its number and caption line (the step's title, or
 * for a lone step the reference's caption or title), its text and callouts, its provenance line
 * ("Open in Atlas" at that step), the draft or withdrawn badge and the expand control at rest.
 * `report`: the step that reports the block's size class (a chapter's first).
 */
function WebStoryStep({
  entry,
  part,
  step,
  text,
  look,
  own,
  report,
  label,
  caption,
  figure,
  children,
}: {
  entry: EmbedEntry;
  part: FigurePart;
  step: FigureStoryStep;
  text?: ReactNode;
  look: FigureLook;
  own: boolean;
  report: boolean;
  label: string | null;
  caption?: string;
  figure?: WebFigure | null;
  children?: ReactNode;
}) {
  const target = useRef<HTMLElement>(null);
  const titleId = useId();
  const request = stepRequest(part, step, look);
  const state = useFigure(request, target);
  const pending = state.status === "waiting" || state.status === "loading";
  const natural =
    state.status === "ready" && state.figure.width && state.figure.height
      ? { width: state.figure.width, height: state.figure.height }
      : null;
  const box = useFigureBox(target, {
    directive: "story",
    natural,
    sizeKey: figureSizeKey({
      publicationId: part.publicationId,
      revisionId: part.revisionId,
      lens: request.lens,
      step: request.step,
    }),
    own,
    pending,
    report,
  });
  const href = storyStepHref(part.documentId, step.number);
  return (
    <figure
      ref={target}
      data-slot="story-figure-step"
      data-web-figure=""
      {...figureMarks(label, caption ?? step.title)}
      data-figure={state.status}
      data-step={step.number}
      aria-busy={state.status === "loading" || undefined}
      className="m-0 flex min-w-0 flex-col gap-2"
    >
      <WebFigureFrame
        track={box.track}
        status={figureStatus(entry)}
        controls={
          state.status === "ready" ? <WebFigureExpand figure={figure} /> : null
        }
        rootProps={
          state.status === "ready" ? figureRootProps(figure) : undefined
        }
      >
        {state.status === "ready" ? (
          <img
            src={state.figure.url}
            alt={step.title}
            width={state.figure.width}
            height={state.figure.height}
            decoding="async"
            data-slot="web-figure-picture"
            className="block h-auto w-auto max-w-full"
            style={own ? pictureBox(box) : undefined}
          />
        ) : pending ? (
          <WebFigurePlaceholder
            style={reservedBox(box, "story")}
            title={step.title}
            kind={L.names.story}
            busy={state.status === "loading"}
          />
        ) : (
          <Text as="span" role="note" className="text-caption">
            {state.status === "unsupported"
              ? STORY_FIGURE_LABELS.noStep
              : STORY_FIGURE_LABELS.stepCouldNotDraw}
          </Text>
        )}
      </WebFigureFrame>
      <WebFigureCaption id={titleId} label={label}>
        {caption ?? step.title}
      </WebFigureCaption>
      {children ? (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 empty:hidden">
          {children}
        </div>
      ) : null}
      {text !== undefined ? (
        <div
          data-slot="story-figure-text-override"
          className="flex min-w-0 flex-col gap-2"
        >
          {text}
        </div>
      ) : step.text ? (
        <StoryMarkdown text={step.text} />
      ) : null}
      {step.callouts.length > 0 ? (
        <ol
          data-slot="story-figure-callouts"
          className="m-0 flex list-none flex-col gap-1 ps-0"
        >
          {step.callouts.map((callout, index) => (
            <li key={`${callout.at}:${index}`} className="flex gap-1.5">
              <span aria-hidden="true" className="font-semibold text-primary">
                {calloutLetter(index)}.
              </span>
              <StoryMarkdown text={callout.text} />
            </li>
          ))}
        </ol>
      ) : null}
      <WebFigureProvenance entry={entry} href={href} describedBy={titleId} />
    </figure>
  );
}

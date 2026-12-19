/**
 * DG-138 step 2: a `::diagram` embed drawn as a figure. The diagram is drawn in the reader's
 * browser (`render-figure.tsx`) once the figure nears the viewport, and shown as an `<img>` of
 * the SVG's object URL: never as inline markup. Its caption is the `caption` attribute, else the
 * part's title (also the image's text alternative); "Open in Atlas" opens the diagram with its
 * lens; `height` caps the image's height in CSS pixels. Until it is drawn, and when this build
 * cannot draw the request, the embed's status placeholder stands in its place; when drawing
 * fails, the placeholder says so. A draft or withdrawn part keeps its status wording, and the drawn
 * figure sits in the same named group (`data-slot="document-embed"`) as its placeholder.
 *
 * Step 5: `lens=visual` draws the diagram page's visual lens the same way (same caption, height,
 * group and "Open in Atlas" link, which keeps `&lens=visual`); a kind of diagram without a
 * visual lens is drawn in its technical lens instead (DG-424), as a story slide's embed is; a
 * story step asked for with the visual lens keeps the placeholder with a short note.
 *
 * DG-138 step 7: a `:::diagram` override's body (`caption`) is shown in place of the caption; the
 * image's text alternative stays the source caption.
 *
 * DG-177 (owner decision 2026-10-18): a reference shows only its drawing unless the author asks
 * for more. The drawing has the clean look (no canvas colour, dots, title block or legend) unless
 * the directive writes one; `title` and `description` stand above it and `caption` is its
 * footer, with no default caption. The diagram's name and "Open in Atlas" are a details card on
 * hover or focus (never on paper); a draft or withdrawn status, a change since approval and an
 * update stay in view under the figure.
 *
 * Owner request 2026-10-19: `details=false` turns the details card off for this reference. The
 * draft or withdrawn status is for the author's screen: paper leaves it out.
 */
import {
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Badge, Text, cn } from "@elabs-ai/components-ui";
import { SurfaceLink } from "../../interaction/surface-link";
import {
  cardFrameProps,
  frameStyles,
  framingOf,
  pictureFills,
  type Framing,
} from "./framing";
import { toHash } from "../../routes/use-hash";
import { managedPath } from "../../state/managed-path";
import {
  CLEAN_LOOK,
  embedDataProps,
  type EmbedEntry,
} from "../document-embeds";
import { UpdatedMarker } from "../reader-marks-view";
import { useFigureDisplay } from "./figure-display";
import {
  REFERENCE_GROUP,
  ReferenceDetails,
  ReferenceFooter,
  ReferenceHeading,
} from "./reference-text";
import {
  DOCUMENT_EMBED_LABELS as L,
  EmbedPlaceholder,
  embedLabel,
} from "./embed-placeholder";
import {
  FIGURE_ROOT_CLASS,
  FigureExpandControl,
  figureRootProps,
  useWebFigures,
  type FigureSlide,
} from "./figure-lightbox";
import {
  useFigure,
  type FigureRequest,
  type FigureState,
} from "./render-figure";
import { FIGURE_LABELS } from "./embed-placeholder";
import {
  paperCard,
  resolveDiagramFrame,
  useDiagramFrameDefault,
  webDropsGround,
  type DiagramFrame,
} from "./diagram-frame";
import { authorSized, useWebBlock } from "../document-web/web-block-context";
import { figureSizeKey } from "../document-web/figure-size-memory";
import { figureMarks, useFigureNumber } from "../document-web/figure-numbers";
import {
  WebFigureCaption,
  WebFigureControls,
  WebFigureExpand,
  WebFigureFrame,
  WebFigureLens,
  type WebFigureLensValue,
  WebFigurePlaceholder,
  WebFigureProvenance,
  figureKind,
  figureStatus,
  pictureBox,
  reservedBox,
  useFigureBox,
} from "./web-figure-frame";
import { frameNote } from "./frame-note";

export { FIGURE_LABELS };

/** The most height a figure keeps for itself while it is drawn, in CSS pixels. */
const RESERVED_HEIGHT = 240;

/**
 * The drawing an embed asks for (DG-285: the reference picker's Expand preview too). DG-468 (one
 * frame per embed): when the document draws its frame around it, the diagram is drawn without its
 * ground panel. On the Web that is `plain` or `card` (the embed's own, else `design`'s default),
 * and (DG-568) an embed nobody chose a frame for, which draws no frame and no ground panel; a
 * written `none` keeps the diagram's canvas. On `paper` (the Pages view and the PDF) only a chosen `card`, the white card:
 * every other paper figure is unframed, so the diagram's own canvas stays its one frame.
 */
export function figureRequest(
  entry: EmbedEntry,
  design: DiagramFrame | null = null,
  paper = false,
): FigureRequest | null {
  if (!entry.part) return null;
  const { lens, step, look, frame, figureStyle, figureHero } =
    entry.attributes ?? {};
  const resolved = resolveDiagramFrame(frame, design);
  const framed = paper ? paperCard(resolved) : webDropsGround(resolved);
  return {
    part: entry.part,
    lens: lens ?? "technical",
    ...(step !== undefined ? { step } : {}),
    // DG-177: the reference's look; written none, the clean drawing.
    look: look ?? CLEAN_LOOK,
    ...(framed ? { ground: false as const } : {}),
    // DG-476: the embed's figure style and hero drawing, over the file's own display.
    ...(figureStyle || figureHero
      ? {
          display: {
            ...(figureStyle ? { style: figureStyle } : {}),
            ...(figureHero ? { hero: figureHero } : {}),
          },
        }
      : {}),
  };
}

/**
 * DG-424: whether a figure refused for its lens is drawn again in the technical lens: the visual
 * lens of a kind that has none (a marketecture, a tree), as a story slide's embed falls back
 * (`slide-embed-figures.ts`). A story step asked for with the visual lens is not: the step is
 * what is refused, and its note says so.
 */
export function fallsBackToTechnical(
  request: FigureRequest | null,
  state: FigureState,
): boolean {
  return (
    request?.lens === "visual" &&
    request.step === undefined &&
    state.status === "unsupported" &&
    state.reason === "lens"
  );
}

/**
 * The figure an embed draws (DG-424): its own request, or the technical lens once the visual
 * lens was refused for the part's kind. `drawn` is the embed as drawn, for the lightbox and the
 * "Open in Atlas" link; the authored embed is never changed.
 */
function useEmbedFigure(
  entry: EmbedEntry,
  target: RefObject<HTMLDivElement | null>,
  design: DiagramFrame | null,
  paper = false,
): { request: FigureRequest | null; state: FigureState; drawn: EmbedEntry } {
  const asked = figureRequest(entry, design, paper);
  const partKey = asked ? JSON.stringify(asked.part) : null;
  // The part whose kind has no visual lens, once the renderer said so.
  const [single, setSingle] = useState<string | null>(null);
  const fallen =
    asked?.lens === "visual" &&
    asked.step === undefined &&
    partKey !== null &&
    single === partKey;
  const request: FigureRequest | null =
    fallen && asked ? { ...asked, lens: "technical" } : asked;
  const state = useFigure(request, target);
  if (!fallen && partKey !== null && fallsBackToTechnical(request, state))
    setSingle(partKey);
  const drawn = useMemo<EmbedEntry>(
    () =>
      fallen
        ? { ...entry, attributes: { ...entry.attributes, lens: "technical" } }
        : entry,
    [entry, fallen],
  );
  return { request, state, drawn };
}

/** The hosted route that opens the embedded diagram, in the embed's lens. */
export function figureHref(entry: EmbedEntry): string | null {
  if (!entry.part) return null;
  return toHash({
    kind: "doc",
    path: managedPath(entry.part.documentId),
    ...(entry.attributes?.lens === "visual" ? { lens: "visual" as const } : {}),
  });
}

/** The short note under the placeholder: a figure that failed, or a visual lens the kind lacks. */
export function figureNote(
  entry: EmbedEntry,
  state: FigureState,
): string | null {
  if (state.status === "failed") return FIGURE_LABELS.couldNotDraw;
  if (
    state.status === "unsupported" &&
    state.reason === "lens" &&
    entry.attributes?.lens === "visual"
  )
    // A step asked for with `lens=visual` is what the renderer refuses first, whatever the kind.
    return entry.attributes.step !== undefined
      ? FIGURE_LABELS.stepIsTechnical
      : FIGURE_LABELS.noVisualLens;
  return null;
}

/** The figure the lightbox shows for an embed (DG-251), with its status as provenance. */
function diagramSlides(
  entry: EmbedEntry,
  status: string | null,
  design: DiagramFrame | null,
  paper = false,
): FigureSlide[] {
  const request = figureRequest(entry, design, paper);
  const attributes = entry.attributes ?? {};
  return request
    ? [
        {
          title: attributes.title ?? entry.target?.title,
          caption: attributes.caption,
          // The part's own name when the figure is retitled, and its status: the dialog's
          // title already names the figure.
          provenance:
            [
              attributes.title && attributes.title !== entry.target?.title
                ? entry.target?.title
                : null,
              status,
            ]
              .filter(Boolean)
              .join(" · ") || undefined,
          href: figureHref(entry),
          picture: {
            kind: "figure",
            request,
            alt:
              attributes.caption ??
              attributes.title ??
              entry.target?.title ??
              "",
          },
        },
      ]
    : [];
}

interface DiagramFigureProps {
  entry: EmbedEntry;
  /** Step 7: an override's body, drawn in place of the caption. */
  caption?: ReactNode;
  /**
   * DG-374: the reference as the directive writes it: the key of the figure's remembered size,
   * known before the references answer (`figureSizeKey`).
   */
  sizeRef?: string;
}

/**
 * DG-374: in the Web presentation (a Web block, not on paper) the figure is drawn in the Web
 * figure frame (`web-figure-frame.tsx`); everywhere else as before.
 */
export function DiagramFigure(props: DiagramFigureProps) {
  const web = useWebBlock();
  const paper = useFigureDisplay().paper === true;
  return web && !paper ? (
    <WebDiagramFigure {...props} />
  ) : (
    <PageDiagramFigure {...props} />
  );
}

function WebDiagramFigure({
  entry: authored,
  caption: override,
  sizeRef,
}: DiagramFigureProps) {
  const target = useRef<HTMLDivElement>(null);
  const captionId = useId();
  // DG-374: the lens the reader chose with the frame's switch (this reader, this visit only; the
  // document's text is never touched). An embed that names its lens keeps it, without a switch.
  const pinned = authored.attributes?.lens !== undefined;
  const [lens, setLens] = useState<WebFigureLensValue | null>(null);
  const entry = useMemo(
    () =>
      lens && !pinned
        ? { ...authored, attributes: { ...authored.attributes, lens } }
        : authored,
    [authored, lens, pinned],
  );
  // DG-467: the frame the document draws: the embed's own, else its design's default, else none
  // (DG-568).
  const design = useDiagramFrameDefault();
  const { frame: documentFrame } = resolveDiagramFrame(
    authored.attributes?.frame,
    design,
  );
  const { request, state, drawn } = useEmbedFigure(entry, target, design);
  const display = useFigureDisplay();
  // The kind has a visual lens: known once the part is drawn, kept while another lens draws.
  const [switchable, setSwitchable] = useState(false);
  if (state.status === "ready" && state.figure.lensSwitch && !switchable)
    setSwitchable(true);
  const lensSwitch =
    !pinned && switchable && (state.status === "ready" || lens);
  const attributes = entry.attributes ?? {};
  const own = !authorSized(attributes);
  const natural =
    state.status === "ready" && state.figure.width && state.figure.height
      ? { width: state.figure.width, height: state.figure.height }
      : null;
  const box = useFigureBox(target, {
    directive: "diagram",
    natural,
    sizeKey: figureSizeKey({
      ref: sizeRef,
      publicationId: entry.part?.publicationId,
      revisionId: entry.part?.revisionId,
      lens: request?.lens ?? attributes.lens,
      step: request?.step ?? attributes.step,
      audience: display.audience,
    }),
    own,
  });
  const framing = framingOf(attributes);
  const frame = frameStyles(
    framing,
    natural ? natural.width / natural.height : null,
    { ownSize: true },
  );
  const status = figureStatus(entry);
  const href = figureHref(drawn);
  const pending = state.status === "waiting" || state.status === "loading";
  const note = figureNote(entry, state);
  const alt =
    attributes.caption ?? attributes.title ?? entry.target?.title ?? "";
  const line =
    override ?? attributes.caption ?? attributes.title ?? entry.target?.title;
  const slides = useMemo(
    () => diagramSlides(drawn, status, design),
    [drawn, status, design],
  );
  const figure = useWebFigures(entry.offset, slides)?.[0];
  const number = useFigureNumber(target, { directive: "diagram" });
  const kind = figureKind(entry);
  return (
    <div
      ref={target}
      data-slot="document-figure"
      data-figure={state.status}
      aria-busy={state.status === "loading" || undefined}
      className="flex min-w-0 flex-col gap-2"
    >
      <div
        role="group"
        aria-label={embedLabel(entry)}
        data-slot="document-embed"
        data-state={entry.state}
        {...embedDataProps(entry)}
        className="min-w-0"
      >
        <figure
          data-slot="web-figure"
          {...figureMarks(number.label, line)}
          className="m-0 flex min-w-0 flex-col gap-2"
        >
          {attributes.description ? (
            <ReferenceHeading description={attributes.description} />
          ) : null}
          <WebFigureFrame
            track={box.track}
            frame={documentFrame}
            status={status}
            controls={
              lensSwitch ? (
                <WebFigureControls>
                  <WebFigureLens
                    lens={request?.lens ?? "technical"}
                    onLens={setLens}
                  />
                  {state.status === "ready" ? (
                    <WebFigureExpand figure={figure} placed={false} />
                  ) : null}
                </WebFigureControls>
              ) : state.status === "ready" ? (
                <WebFigureExpand figure={figure} />
              ) : null
            }
            rootProps={
              state.status === "ready" ? figureRootProps(figure) : undefined
            }
          >
            {state.status === "ready" ? (
              own ? (
                <img
                  src={state.figure.url}
                  alt={alt}
                  width={state.figure.width}
                  height={state.figure.height}
                  decoding="async"
                  data-slot="web-figure-picture"
                  className="block h-auto max-w-full"
                  style={pictureBox(box)}
                />
              ) : (
                // An authored width, alignment or crop wins (`framing.ts`).
                <div
                  data-slot="framed-picture-window"
                  data-align={framing.align}
                  className={cn("max-w-full", framing.crop && "rounded-md")}
                  style={{ ...frame.box, ...frame.window }}
                >
                  <img
                    src={state.figure.url}
                    alt={alt}
                    width={state.figure.width}
                    height={state.figure.height}
                    decoding="async"
                    data-slot="web-figure-picture"
                    className={cn(
                      "block h-auto max-w-full",
                      !framing.crop &&
                        (pictureFills(framing) ? "w-full" : "w-auto"),
                    )}
                    style={framing.crop ? frame.picture : undefined}
                  />
                </div>
              )
            ) : (
              <WebFigurePlaceholder
                style={reservedBox(box, "diagram")}
                title={entry.target?.title}
                kind={kind}
                busy={pending}
              />
            )}
          </WebFigureFrame>
          <WebFigureCaption id={captionId} label={number.label}>
            {line}
          </WebFigureCaption>
          {/* DG-143: a part changed since the reader's last visit carries "Updated", under the
              caption as a Web story step's does (the Web figure is never on paper). */}
          {entry.part?.documentId ? (
            <div
              data-slot="document-figure-marks"
              className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 empty:hidden"
            >
              <UpdatedMarker documentId={entry.part.documentId} />
            </div>
          ) : null}
          <WebFigureProvenance
            entry={entry}
            href={href}
            describedBy={line ? captionId : undefined}
          />
        </figure>
      </div>
      {note ? (
        <Text as="span" role="note" className="text-caption">
          {note}
        </Text>
      ) : null}
    </div>
  );
}

function PageDiagramFigure({ entry, caption: override }: DiagramFigureProps) {
  const target = useRef<HTMLDivElement>(null);
  const captionId = useId();
  const design = useDiagramFrameDefault();
  const { state, drawn } = useEmbedFigure(entry, target, design, true);
  // DG-177: the footer is the author's caption only; the text alternative falls back to the
  // reference's title and then the diagram's.
  const attributes = entry.attributes ?? {};
  const alt =
    attributes.caption ?? attributes.title ?? entry.target?.title ?? "";
  const height = attributes.height;
  // DG-467: on paper a chosen card (the embed's or its design's) draws the white card; none,
  // plain and no choice draw the unframed paper figure.
  const card = paperCard(resolveDiagramFrame(attributes.frame, design));
  const { card: _written, ...written } = framingOf(attributes);
  const framing: Framing = card ? { ...written, card: true } : written;
  const frame = frameStyles(
    framing,
    state.status === "ready" && state.figure.height
      ? state.figure.width / state.figure.height
      : null,
    { ownSize: true },
  );
  const href = figureHref(drawn);
  const paper = useFigureDisplay().paper === true;
  // The status is for the author on screen; paper (the page view and the PDF) is what readers
  // get, so a draft's "readers will not see this" is not printed under the figure.
  const status = paper
    ? null
    : entry.state === "draft"
      ? L.draft
      : entry.state === "withdrawn"
        ? L.withdrawn
        : null;
  const footer = override ?? attributes.caption;
  const pending = state.status === "waiting" || state.status === "loading";
  const note = figureNote(entry, state);
  // DG-476: a style frame that could not be drawn, or came out over the budget, is said under
  // the figure on paper only (the Pages view and the PDF), never on screen.
  const styleNote =
    paper && state.status === "ready" ? frameNote(state.figure.frames) : null;
  // DG-251: a figure of the Web presentation, expandable once it is drawn.
  const slides = useMemo(
    () => diagramSlides(drawn, status, design, true),
    [drawn, status, design],
  );
  const figure = useWebFigures(entry.offset, slides)?.[0];
  return (
    <div
      ref={target}
      data-slot="document-figure"
      data-figure={state.status}
      aria-busy={state.status === "loading" || undefined}
      className="flex min-w-0 flex-col gap-2"
      style={
        pending
          ? {
              minHeight: `${Math.min(height ?? RESERVED_HEIGHT, RESERVED_HEIGHT)}px`,
            }
          : undefined
      }
    >
      {state.status === "ready" ? (
        // The same named group as the placeholder it replaces, so the embed keeps its name,
        // kind and status while it changes from placeholder to figure.
        <div
          role="group"
          aria-label={embedLabel(entry)}
          data-slot="document-embed"
          data-state={entry.state}
          {...embedDataProps(entry)}
          className="min-w-0"
        >
          <figure
            {...figureRootProps(figure)}
            className={cn(
              "m-0 flex min-w-0 flex-col items-start gap-2",
              REFERENCE_GROUP,
              framing.card && "atlas-card-frame",
              figure && FIGURE_ROOT_CLASS,
            )}
            data-align={framing.align}
            data-cropped={framing.crop ? "true" : undefined}
            {...cardFrameProps(framing)}
            style={frame.box}
          >
            <FigureExpandControl figure={figure} />
            <ReferenceHeading
              title={attributes.title}
              description={attributes.description}
            />
            {/* DG-161: the figure's crop window, width and alignment (`framing.ts`). */}
            <div
              data-slot="framed-picture-window"
              className={cn("max-w-full", framing.crop && "rounded-md")}
              style={frame.window}
            >
              <img
                src={state.figure.url}
                alt={alt}
                width={state.figure.width}
                height={state.figure.height}
                decoding="async"
                className={cn(
                  "block h-auto max-w-full",
                  !framing.crop && !framing.card && "rounded-md",
                  !framing.crop &&
                    (pictureFills(framing) ? "w-full" : "w-auto"),
                )}
                style={
                  framing.crop
                    ? frame.picture
                    : height
                      ? { maxHeight: `${height}px` }
                      : undefined
                }
              />
            </div>
            <ReferenceFooter id={captionId}>
              {override !== undefined ? (
                <div
                  data-slot="document-figure-caption-override"
                  className="flex min-w-0 flex-col gap-2 text-body text-foreground"
                >
                  {override}
                </div>
              ) : (
                footer
              )}
            </ReferenceFooter>
            {/* A draft or withdrawn part, a change since approval and an update stay in view. */}
            {status ||
            styleNote ||
            entry.target?.changedSinceApproval ||
            (!paper && entry.part?.documentId) ? (
              <div
                data-slot="document-figure-marks"
                className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 empty:hidden"
              >
                {status ? (
                  <Text
                    as="span"
                    className="text-caption text-muted-foreground"
                  >
                    {status}
                  </Text>
                ) : null}
                {styleNote ? (
                  <Text
                    as="span"
                    data-slot="document-figure-style-note"
                    className="text-caption text-muted-foreground"
                  >
                    {styleNote}
                  </Text>
                ) : null}
                {entry.target?.changedSinceApproval ? (
                  <Badge variant="outline">{L.changedSinceApproval}</Badge>
                ) : null}
                {paper ? null : (
                  <UpdatedMarker documentId={entry.part?.documentId} />
                )}
              </div>
            ) : null}
            {!paper && attributes.details !== false ? (
              <ReferenceDetails>
                <Text as="span" className="font-medium break-words">
                  {entry.target?.title ?? embedLabel(entry)}
                </Text>
                {href ? (
                  <SurfaceLink
                    href={href}
                    aria-describedby={footer ? captionId : undefined}
                  >
                    {FIGURE_LABELS.openInAtlas}
                  </SurfaceLink>
                ) : null}
              </ReferenceDetails>
            ) : null}
          </figure>
        </div>
      ) : (
        <EmbedPlaceholder entry={entry} />
      )}
      {note ? (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <Text as="span" role="note" className="text-caption">
            {note}
          </Text>
          {href ? (
            <SurfaceLink href={href}>{FIGURE_LABELS.openInAtlas}</SurfaceLink>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

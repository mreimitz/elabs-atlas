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
 * visual lens keeps the placeholder with a short note saying so.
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
import { useId, useMemo, useRef, type ReactNode } from "react";
import { Badge, Text, cn } from "@elabs-ai/components-ui";
import { SurfaceLink } from "../../interaction/surface-link";
import {
  cardFrameProps,
  frameStyles,
  framingOf,
  pictureFills,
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

export { FIGURE_LABELS };

/** The most height a figure keeps for itself while it is drawn, in CSS pixels. */
const RESERVED_HEIGHT = 240;

/** The drawing an embed asks for (DG-285: the reference picker's Expand preview too). */
export function figureRequest(entry: EmbedEntry): FigureRequest | null {
  if (!entry.part) return null;
  const { lens, step, look } = entry.attributes ?? {};
  return {
    part: entry.part,
    lens: lens ?? "technical",
    ...(step !== undefined ? { step } : {}),
    // DG-177: the reference's look; written none, the clean drawing.
    look: look ?? CLEAN_LOOK,
  };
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

export function DiagramFigure({
  entry,
  caption: override,
}: {
  entry: EmbedEntry;
  /** Step 7: an override's body, drawn in place of the caption. */
  caption?: ReactNode;
}) {
  const target = useRef<HTMLDivElement>(null);
  const captionId = useId();
  const state = useFigure(figureRequest(entry), target);
  // DG-177: the footer is the author's caption only; the text alternative falls back to the
  // reference's title and then the diagram's.
  const attributes = entry.attributes ?? {};
  const alt =
    attributes.caption ?? attributes.title ?? entry.target?.title ?? "";
  const height = attributes.height;
  const framing = framingOf(attributes);
  const frame = frameStyles(
    framing,
    state.status === "ready" && state.figure.height
      ? state.figure.width / state.figure.height
      : null,
    { ownSize: true },
  );
  const href = figureHref(entry);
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
  // DG-251: a figure of the Web presentation, expandable once it is drawn.
  const slides = useMemo<FigureSlide[]>(() => {
    const request = figureRequest(entry);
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
  }, [entry, status]);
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

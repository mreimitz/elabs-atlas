/**
 * DG-540: `::whiteboard{ref=ws/<id> scope title description caption width align}`, a board (kind
 * `whiteboard`) placed in a document, whole or the part its `scope` names. It draws the revision
 * the document's save pinned (a reader's publication pin, the writer's head while editing), read
 * through the authorized snapshot read every card uses (`part-content.ts`; the caller reads it
 * and passes its state, so this file stays out of the figures' import cycle, DG-219). The board's
 * code (`whiteboard-figure-sheet.tsx`) loads lazily, through the loader the entry hands in
 * (`whiteboard-sheet-slot.tsx`: a dynamic import of it from here would join the figures' cycle).
 * Where no entry provided it, the figure keeps its grey waiting block.
 * A print (`track` in `figure-display.ts`) waits until the board's previews have drawn
 * (`whiteboard-settle.ts`).
 *
 * States (the item's figure states): loading is a grey block of the scope's shape; a reader who
 * may not read the board gets "You do not have access to this whiteboard." and no title; a board
 * in the trash (the resolver's `withdrawn`) "This whiteboard is no longer available."; a scope the
 * pinned revision no longer has "This part of the whiteboard was removed.". The reference's own
 * title and description stand above, its caption below (`reference-text.tsx`); `width` and `align`
 * frame it as they frame a figure (`framing.ts`).
 */
import { Text, cn } from "@elabs-ai/components-ui";
import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { toHash } from "../../routes/use-hash";
import { managedPath } from "../../state/managed-path";
import { embedDataProps, type EmbedEntry } from "../document-embeds";
import { UpdatedMarker } from "../reader-marks-view";
import { pictureAspect } from "../../whiteboard/picture-aspect";
import { embedLabel } from "./embed-placeholder";
import { useFigureDisplay } from "./figure-display";
import {
  FIGURE_ROOT_CLASS,
  FigureExpandControl,
  figureRootProps,
  useWebFigures,
  type FigureSlide,
} from "./figure-lightbox";
import { cardFrameProps, frameStyles, framingOf } from "./framing";
import type { PartContentState } from "./part-content";
import { boardSettled } from "./whiteboard-settle";
import { whiteboardFigureSheet } from "./whiteboard-sheet-slot";
import { ReferenceFooter, ReferenceHeading } from "./reference-text";

export const WHITEBOARD_FIGURE_LABELS = {
  restricted: "You do not have access to this whiteboard.",
  removed: "This part of the whiteboard was removed.",
  unavailable: "This whiteboard is no longer available.",
  couldNotRead: "This whiteboard could not be shown here.",
  invalid: "This whiteboard has errors. Open it in Atlas to fix them.",
} as const;

const L = WHITEBOARD_FIGURE_LABELS;

/** The shape a figure keeps before its board is read: a rectangle's own, else the default. */
function waitingAspect(entry: EmbedEntry): number {
  const scope = entry.attributes?.boardScope;
  return pictureAspect(scope?.type === "rect" ? scope.rect : null);
}

/** A block of the figure's shape with one line in it: a figure that has nothing to draw. */
function FigureNote({ note, aspect }: { note: string; aspect: number }) {
  return (
    <div
      data-slot="whiteboard-figure-note"
      className="flex w-full items-center justify-center rounded-md bg-muted p-6 text-center"
      style={{ aspectRatio: aspect }}
    >
      <Text as="span" role="note" className="text-muted-foreground">
        {note}
      </Text>
    </div>
  );
}

/**
 * A board the reader may not open, or that is in the trash: its note in the figure's frame, with
 * no title, description or caption of it (the reader may not know what it is).
 */
export function WhiteboardNote({ entry }: { entry: EmbedEntry }) {
  const note = entry.state === "withdrawn" ? L.unavailable : L.restricted;
  const framing = framingOf(entry.attributes ?? {});
  return (
    <figure
      role="group"
      aria-label={note}
      data-slot="document-embed"
      data-state={entry.state}
      data-figure="whiteboard"
      {...embedDataProps(entry)}
      data-align={framing.align}
      className="m-0 flex min-w-0 max-w-full flex-col"
      style={frameStyles(framing).box}
    >
      <FigureNote note={note} aspect={waitingAspect(entry)} />
    </figure>
  );
}

/**
 * The placed board of `entry`, from `state`, its part's read (`usePartContent(entry.part,
 * target)`); `target` is the grey block that read waits to see.
 */
export function WhiteboardFigure({
  entry,
  state,
  target,
}: {
  entry: EmbedEntry;
  state: PartContentState;
  target: RefObject<HTMLDivElement | null>;
}) {
  const { paper = false, track } = useFigureDisplay();
  const attributes = entry.attributes;
  const framing = framingOf(attributes ?? {});
  const text = state.status === "ready" ? state.content.text : null;
  const aspect = waitingAspect(entry);
  const Sheet = whiteboardFigureSheet();
  const label = embedLabel(entry);
  // The lightbox's one slide: the same part, from the same text (a click, Enter or a tap opens it).
  const part = entry.part;
  const scope = attributes?.boardScope ?? null;
  const slides = useMemo<FigureSlide[] | null>(
    () =>
      text === null || !part
        ? state.status === "failed"
          ? []
          : null
        : [
            {
              title: attributes?.title ?? entry.target?.title,
              caption: attributes?.caption,
              href: toHash({ kind: "doc", path: managedPath(part.documentId) }),
              picture: {
                kind: "board",
                text,
                scope,
                boardId: part.documentId,
                publicationId: part.publicationId,
                alt: label,
              },
            },
          ],
    [
      text,
      part,
      scope,
      label,
      state.status,
      attributes?.title,
      attributes?.caption,
      entry.target?.title,
    ],
  );
  const figure = useWebFigures(entry.offset, slides, { picture: true })?.[0];
  // A print waits until the board's previews have drawn (`whiteboard-settle.ts`).
  const root = useRef<HTMLElement | null>(null);
  const drawn = text !== null && Sheet !== null;
  useEffect(() => {
    if (!track || !drawn || !root.current) return;
    const left = new AbortController();
    track(boardSettled(root.current, { signal: left.signal }));
    return () => left.abort();
  }, [track, drawn, text]);
  let drawing: ReactNode;
  if (state.status === "failed" || (state.status === "ready" && text === null))
    drawing = <FigureNote note={L.couldNotRead} aspect={aspect} />;
  else if (text === null || !entry.part)
    drawing = (
      <div
        ref={target}
        data-slot="whiteboard-figure-loading"
        aria-busy="true"
        className="w-full rounded-md bg-muted"
        style={{ aspectRatio: aspect }}
      />
    );
  else if (!Sheet)
    drawing = (
      <div
        data-slot="whiteboard-figure-loading"
        aria-busy="true"
        className="w-full rounded-md bg-muted"
        style={{ aspectRatio: aspect }}
      />
    );
  else {
    drawing = (
      <Suspense
        fallback={
          <div
            data-slot="whiteboard-figure-loading"
            aria-busy="true"
            className="w-full rounded-md bg-muted"
            style={{ aspectRatio: aspect }}
          />
        }
      >
        <Sheet
          text={text}
          scope={attributes?.boardScope ?? null}
          boardId={entry.part.documentId}
          publicationId={entry.part.publicationId}
          label={label}
          invalid={<FigureNote note={L.invalid} aspect={aspect} />}
          removed={<FigureNote note={L.removed} aspect={aspect} />}
        />
      </Suspense>
    );
  }
  return (
    <figure
      ref={root}
      role="group"
      aria-label={label}
      data-slot="document-embed"
      data-state={entry.state}
      data-figure="whiteboard"
      {...embedDataProps(entry)}
      data-align={framing.align}
      {...cardFrameProps(framing)}
      {...figureRootProps(figure)}
      className={cn(
        "m-0 flex min-w-0 max-w-full flex-col gap-3",
        framing.card && "atlas-card-frame",
        figure && FIGURE_ROOT_CLASS,
      )}
      style={frameStyles(framing).box}
    >
      <FigureExpandControl figure={figure} />
      <ReferenceHeading
        title={attributes?.title}
        description={attributes?.description}
      />
      {paper ? null : <UpdatedMarker documentId={entry.part?.documentId} />}
      {drawing}
      <ReferenceFooter>{attributes?.caption || null}</ReferenceFooter>
    </figure>
  );
}

/**
 * DG-554: `::chart-asset{ref=ws/<id> title description caption width align heading}`, a saved chart
 * (kind `chart`) placed in a document. It draws the revision the document's save pinned (a
 * reader's publication pin, the writer's head while editing), read through the authorized
 * snapshot read every card uses (`part-content.ts`; the caller reads it and passes its state,
 * so this file stays out of the figures' import cycle, DG-219), with the chart page's own drawing
 * (`ChartSheet`, src/chart/), card forms and drawn forms alike. The chart code loads lazily
 * (`chart-figure-sheet.tsx`).
 *
 * The reference's own title and description stand above the chart and its caption below it
 * (`reference-text.tsx`); `width` and `align` frame it as they frame a figure (`framing.ts`).
 * DG-562: `heading=false` draws it without the chart's headline and subheader, here only.
 * DG-558: a chart with steps offers its walkthrough under the drawing; paper shows it whole.
 * Until the chart is read, the status placeholder stands in place; a revision that cannot be read
 * or does not hold a valid chart keeps it with a short note. A restricted, unresolved or
 * wrong-kind reference never reaches this component: the embed keeps the neutral placeholder.
 *
 * A newer revision of the chart is shown to the person who may save the document by the
 * document bar's notice (DG-469 `stale-pins.ts`), whose Update pins re-saves the document and
 * pins the head. Readers keep the pinned revision.
 */
import { cn } from "@elabs-ai/components-ui";
import { lazy, Suspense, useEffect, type RefObject } from "react";
import { embedDataProps, type EmbedEntry } from "../document-embeds";
import { UpdatedMarker } from "../reader-marks-view";
import {
  EmbedPlaceholder,
  NotedPlaceholder,
  embedLabel,
} from "./embed-placeholder";
import { useFigureDisplay } from "./figure-display";
import { cardFrameProps, frameStyles, framingOf } from "./framing";
import type { PartContentState } from "./part-content";
import { ReferenceFooter, ReferenceHeading } from "./reference-text";

export const CHART_FIGURE_LABELS = {
  couldNotRead: "This chart could not be shown here.",
  invalid: "This chart has errors. Open it in Atlas to fix them.",
} as const;

const loadSheet = () => import("./chart-figure-sheet");
const ChartFigureSheet = lazy(loadSheet);

/**
 * The placed chart of `entry`, from `state`, its part's read (`usePartContent(entry.part,
 * target)`); `target` is the placeholder that read waits to see.
 */
export function ChartFigure({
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
  // A print view waits for the chart's code as for a figure's drawing.
  useEffect(() => {
    if (text === null || !track) return;
    track(loadSheet().then((sheet) => sheet.preloadChart(text)));
  }, [text, track]);
  if (state.status === "failed" || (state.status === "ready" && text === null))
    return (
      <NotedPlaceholder entry={entry} note={CHART_FIGURE_LABELS.couldNotRead} />
    );
  if (text === null) return <EmbedPlaceholder entry={entry} ref={target} />;
  const invalid = (
    <NotedPlaceholder entry={entry} note={CHART_FIGURE_LABELS.invalid} />
  );
  return (
    <figure
      role="group"
      aria-label={embedLabel(entry)}
      data-slot="document-embed"
      data-state={entry.state}
      data-figure="chart"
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
      {paper ? null : <UpdatedMarker documentId={entry.part?.documentId} />}
      <Suspense
        fallback={
          <div
            data-slot="chart-figure-loading"
            aria-hidden="true"
            className="aspect-[16/9] w-full rounded-md bg-muted"
          />
        }
      >
        <ChartFigureSheet
          text={text}
          paper={paper}
          invalid={invalid}
          hideHeading={attributes?.heading === false}
          walkthrough
        />
      </Suspense>
      <ReferenceFooter>{attributes?.caption || null}</ReferenceFooter>
    </figure>
  );
}

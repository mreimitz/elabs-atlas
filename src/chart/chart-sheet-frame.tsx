/**
 * DG-562: the frame of a chart sheet, shared by the chart sheet (`chart-sheet.tsx`) and the
 * card sheet (`chart-card-sheet.tsx`): the footer (source line, byline, data download, logo),
 * the description for screen readers (DG-561), and, while the chart is edited, one quiet line
 * naming the frame texts that are switched off.
 *
 * Frame texts switch on and off in one place, their settings entry (lead review, one entry per
 * action): selecting a text on the chart opens its entry, and so does its name in the "Hidden:"
 * line, since a hidden text cannot be selected on the chart.
 */
import type { ReactNode } from "react";
import { Button, cn } from "@elabs-ai/components-ui";
import { BrandLogo } from "../shell/brand-logo";
import type { Chart } from "../spec/chart-source.mjs";
import {
  chartDataFileName,
  chartDataHref,
  FRAME_TEXT_LABELS,
  hiddenFrameTexts,
} from "./chart-frame.mjs";
import {
  isSheetSelected,
  SHEET_FOOTER_CLASS,
  SHEET_FOOTER_STYLE,
  type ChartSheetSelection,
} from "./chart-sheet-shared";
import { SheetThing, SHEET_FOCUS } from "./chart-sheet-thing";

/** The selection of an edited sheet; absent, the sheet is read. */
export interface SheetSelect {
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
}

/**
 * DG-561: the authored description, for a screen reader only. It is read once, where it stands:
 * after the headline and the subheader, before the parts, whose generated texts give the numbers.
 */
export function SheetDescription({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <div className="relative">
      <p data-part="chart-description" className="sr-only">
        {text}
      </p>
    </div>
  );
}

/**
 * One quiet line naming the hidden frame texts while the chart is edited; each name selects
 * its text, which opens its settings entry with its switch.
 */
export function HiddenTexts({
  chart,
  selected,
  onSelect,
}: { chart: Pick<Chart, "text"> } & SheetSelect) {
  const hidden = hiddenFrameTexts(chart);
  if (!onSelect || hidden.length === 0) return null;
  return (
    <div
      data-part="chart-hidden-texts"
      className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
    >
      <span>Hidden:</span>
      {hidden.map((slot) => (
        <Button
          key={slot}
          type="button"
          variant="secondary"
          size="sm"
          data-hidden-text={slot}
          aria-pressed={isSheetSelected(selected, slot)}
          className="h-6 px-2 text-xs"
          onClick={() => onSelect({ kind: slot })}
        >
          {FRAME_TEXT_LABELS[slot]}
        </Button>
      ))}
    </div>
  );
}

/**
 * The footer of a sheet: the source line, the byline, the data download (not on paper: a link
 * cannot be followed there) and the logo. Nothing when all of them are off.
 */
export function SheetFooter({
  chart,
  source,
  byline,
  download,
  logo,
  period,
  paper,
  selected,
  onSelect,
}: {
  chart: Pick<Chart, "data" | "title">;
  /** The source line as drawn (a button or the text editor while editing), or null. */
  source: ReactNode;
  /** The byline as drawn, or null. */
  byline: ReactNode;
  download: boolean;
  logo: boolean;
  /** A card chart's period and as-of. */
  period?: string;
  paper: boolean;
} & SheetSelect) {
  const link = download && !paper;
  if (!source && !byline && !link && !logo && !period) return null;
  return (
    <figcaption
      data-part="chart-footer"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-1",
        SHEET_FOOTER_CLASS,
      )}
      style={SHEET_FOOTER_STYLE}
    >
      <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5">
        {source ? <span data-part="chart-source">{source}</span> : null}
        {byline ? <span data-part="chart-byline">{byline}</span> : null}
        {period ? <span data-part="chart-period">{period}</span> : null}
      </span>
      {link || logo ? (
        <span className="flex items-center gap-x-4">
          {link ? (
            onSelect ? (
              // While edited, the download is a thing to select, not a link to follow.
              <SheetThing
                kind="download"
                selected={selected}
                onSelect={onSelect}
              >
                <span
                  data-part="chart-download"
                  className="underline underline-offset-2"
                >
                  Download the data
                </span>
              </SheetThing>
            ) : (
              <a
                data-part="chart-download"
                href={chartDataHref(chart)}
                download={chartDataFileName(chart)}
                className={`rounded-sm underline underline-offset-2 ${SHEET_FOCUS}`}
              >
                Download the data
              </a>
            )
          ) : null}
          {logo ? (
            <SheetThing kind="logo" selected={selected} onSelect={onSelect}>
              <span data-part="chart-logo" className="inline-flex items-center">
                <BrandLogo className="h-5" />
              </span>
            </SheetThing>
          ) : null}
        </span>
      ) : null}
    </figcaption>
  );
}

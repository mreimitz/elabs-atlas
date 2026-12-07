/**
 * DG-562: what ties the parts of a combined chart together on the sheet: the one colour key
 * over the parts, and the key figures, which carry the colour of the series they are about and
 * follow the point a reader hovers in a chart part.
 *
 * Where the parts share one colour per series, a key entry and a figure about a series are
 * toggles for a reader: one click draws that series in its colour and the others in grey, in
 * every part; a second click ends it. In the editor the same click selects (the series, the
 * part), and on paper there is nothing to click. The key stands in for the colour keys the
 * parts would each draw, so it adds no second one.
 *
 * Accessibility: a toggle says whether it is pressed; a series is never told by colour alone,
 * because its name stands beside its colour. What a hover shows is said once, by the part that
 * is pointed at, so the hovered figure is hidden from a screen reader.
 */
import type { ReactNode } from "react";
import type {
  ChartSheetModel,
  SheetFigureAt,
  SheetPart,
} from "./chart-sheet-model.mjs";
import {
  seriesInk,
  SHEET_INK,
  type ChartSheetSelection,
} from "./chart-sheet-shared";
import { SHEET_FOCUS, SheetThing } from "./chart-sheet-thing";

interface Selecting {
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
}

/** The colour of a series beside its name. */
function Swatch({
  series,
}: {
  series: { tone: "emphasis" | "context" | "plain"; color: string | null };
}) {
  return (
    <span
      data-part="chart-swatch"
      data-tone={series.tone}
      aria-hidden="true"
      className="mr-1.5 inline-block size-2 rounded-xs"
      style={{
        background: seriesInk(series),
        // The colour is content: a browser keeps it on paper.
        printColorAdjust: "exact",
      }}
    />
  );
}

/** A reader's toggle of one series. The click ends here: around a sheet it may mean more. */
function HighlightToggle({
  seriesKey,
  pressed,
  onToggle,
  block = false,
  children,
}: {
  seriesKey: string;
  pressed: boolean;
  onToggle: (key: string) => void;
  block?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-part="chart-highlight"
      data-series={seriesKey}
      aria-pressed={pressed}
      className={`cursor-pointer rounded-sm text-left font-[inherit] text-inherit ${block ? "block w-full" : ""} ${SHEET_FOCUS}`}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(seriesKey);
      }}
    >
      {children}
    </button>
  );
}

/** The colour key of every part that shares the colours: each series' colour and name. */
export function SheetColourKey({
  linked,
  onToggle,
  selected,
  onSelect,
}: Selecting & {
  linked: NonNullable<ChartSheetModel["linked"]>;
  /** Given, an entry highlights its series. */
  onToggle?: (key: string) => void;
}) {
  // DG-558: a series no part draws at this step needs no colour explained.
  const shown = linked.series.filter((series) => series.shown);
  return (
    <ul
      data-part="chart-colour-key"
      aria-label="Colours"
      className="m-0 mt-3 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[13px] leading-[18px]"
    >
      {shown.map((series) => {
        const entry = (
          <>
            <Swatch series={series} />
            <span
              style={{
                color: series.tone === "context" ? SHEET_INK.muted : undefined,
                fontWeight: series.tone === "emphasis" ? 600 : undefined,
              }}
            >
              {series.name}
            </span>
          </>
        );
        return (
          <li key={series.key} data-series={series.key} className="m-0 p-0">
            {onToggle && !onSelect ? (
              <HighlightToggle
                seriesKey={series.key}
                pressed={linked.highlight === series.key}
                onToggle={onToggle}
              >
                {entry}
              </HighlightToggle>
            ) : (
              <SheetThing
                kind="series"
                id={series.key}
                selected={selected}
                onSelect={onSelect}
              >
                {entry}
              </SheetThing>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A key figure: its value and its label, at rest or as it stands at the hovered point. */
export function SheetFigure({
  part,
  at,
  highlight,
  onToggle,
  selected,
  onSelect,
}: Selecting & {
  part: Extract<SheetPart, { kind: "figure" }>;
  /** The figure at the hovered point; null at rest. */
  at: SheetFigureAt | null;
  /** The series the reader highlighted. */
  highlight: string | null;
  onToggle?: (key: string) => void;
}) {
  const lines = (
    now: Pick<SheetFigureAt, "value" | "label" | "color" | "tone">,
    hovered: boolean,
  ) => (
    <>
      <span
        className="block text-[28px] leading-8 font-semibold tabular-nums"
        style={{
          // With shared colours the swatch tells the series and the number stays in plain ink.
          color:
            part.emphasised && !part.color ? SHEET_INK.emphasis : undefined,
        }}
      >
        {now.value ?? <span aria-label="No value in this state">–</span>}
      </span>
      <span
        className={`block text-[13px] leading-[18px] ${hovered ? "truncate" : ""}`}
        style={{ color: SHEET_INK.muted }}
      >
        {now.color ? <Swatch series={now} /> : null}
        {now.label}
      </span>
    </>
  );
  // The hovered figure lies over the one at rest, which keeps its room: nothing moves.
  const body = (
    <span className="relative block">
      <span className={at ? "block opacity-0" : "block"}>
        {lines(part, false)}
      </span>
      {at ? (
        <span
          data-part="chart-figure-at"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 block"
        >
          {lines(at, true)}
        </span>
      ) : null}
    </span>
  );
  if (onToggle && !onSelect && part.color && part.seriesKey !== null)
    return (
      <HighlightToggle
        seriesKey={part.seriesKey}
        pressed={highlight === part.seriesKey}
        onToggle={onToggle}
        block
      >
        {body}
      </HighlightToggle>
    );
  return (
    <SheetThing
      kind="part"
      id={part.id}
      block
      selected={selected}
      onSelect={onSelect}
    >
      {body}
    </SheetThing>
  );
}

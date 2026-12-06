/**
 * DG-555: the chart sheet, the drawing of a chart of the chart format, version 1
 * (docs/chart-format.md): its headline, subheader and source with the placeholders filled, its
 * parts on a grid of twelve columns, and the chart with its panels, marks and emphasis, at one
 * step of the walkthrough and one width.
 *
 * Thin by design: `chart-sheet-model.mjs` works out everything that is drawn, and this file
 * lays it out. The chart itself (`chart-sheet-plot.tsx`) holds the chart library and is loaded
 * lazily, so the library stays out of the main bundle.
 *
 * Editing (all optional, given by the chart editor): `onSelect` makes every thing a button;
 * `onEditText` lets a double click (or Enter on the selected text) edit a text in place, as
 * authored, with its placeholders; `onMarkValue` lets a reference line be dragged.
 *
 * Accessibility: the sheet is a `figure` named by its filled headline; each panel is named by
 * its title and carries a text alternative; a selectable thing is a button; the emphasised
 * panel and figure are never told by colour alone.
 */
import {
  lazy,
  Suspense,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { prefersReducedMotion } from "../motion";
import type { Chart } from "../spec/chart-source.mjs";
import {
  chartSheetModel,
  type SheetPart,
  type SheetWidth,
} from "./chart-sheet-model.mjs";
import {
  isSheetSelected,
  SHEET_INK,
  SHEET_SELECTED_RING,
  type ChartSheetSelection,
  type ChartSheetThing,
} from "./chart-sheet-shared";

export type { ChartSheetSelection, ChartSheetThing, SheetWidth };

/** The chart library's chunk, loaded once; a caller may start the load early. */
let plotLoad: Promise<typeof import("./chart-sheet-plot")> | null = null;
export const loadChartSheetPlot = () =>
  (plotLoad ??= import("./chart-sheet-plot"));
const ChartSheetPlot = lazy(loadChartSheetPlot);

export interface ChartSheetProps {
  /** A valid chart, as `loadChart` returns it. */
  chart: Chart;
  /** The step of the walkthrough to draw; the chart as authored when absent. */
  stepId?: string | null;
  /**
   * The preview width: the sheet is laid out for it and is no wider. Absent: the full layout,
   * as wide as its container.
   */
  width?: SheetWidth;
  /** The selected thing, drawn with a ring. */
  selected?: ChartSheetSelection | null;
  /** Given, every selectable thing is a button that reports itself here. */
  onSelect?: (selection: ChartSheetSelection) => void;
  /**
   * Given, a text (headline, subheader, source line, text part) is edited in place after a
   * double click; called with the text as authored when the edit is committed.
   */
  onEditText?: (selection: ChartSheetSelection, text: string) => void;
  /** Given, a reference line is dragged up and down; called with whole units as it moves. */
  onMarkValue?: (id: string, value: number) => void;
  /** The drag of a reference line ended. */
  onMarkDragEnd?: (id: string) => void;
  /** Drawn for paper (print, PDF): nothing animates and nothing follows the pointer. */
  paper?: boolean;
  className?: string;
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** A text being edited in place: what it is, and the text as authored. */
interface TextEdit {
  selection: ChartSheetSelection;
  label: string;
  text: string;
}

/**
 * The field a text is edited in, in the text's own type: Enter or leaving it commits, Escape
 * gives the edit up.
 */
function TextEditor({
  edit,
  onCommit,
  onCancel,
}: {
  edit: TextEdit;
  onCommit: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(edit.text);
  return (
    <textarea
      data-part="chart-text-editor"
      aria-label={edit.label}
      autoFocus
      rows={Math.max(1, Math.ceil(text.length / 60))}
      value={text}
      className={`block w-full resize-none rounded-sm bg-transparent p-0 font-[inherit] text-inherit ${FOCUS}`}
      style={{
        lineHeight: "inherit",
        letterSpacing: "inherit",
        fieldSizing: "content",
        boxShadow: SHEET_SELECTED_RING,
      }}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => onCommit(text)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          onCommit(text);
        } else if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
    />
  );
}

/** A thing of the sheet: a button when the sheet is selectable, plain content otherwise. */
function Thing({
  kind,
  id,
  selected,
  onSelect,
  onEdit,
  block = false,
  children,
}: {
  kind: ChartSheetThing;
  id?: string;
  selected?: ChartSheetSelection | null;
  onSelect?: (selection: ChartSheetSelection) => void;
  /** Given, a double click (or Enter on the selected thing) starts editing its text. */
  onEdit?: () => void;
  /** Fills its row (a part); otherwise as wide as its text. */
  block?: boolean;
  children: ReactNode;
}) {
  if (!onSelect) return <>{children}</>;
  const on = isSheetSelected(selected, kind, id);
  return (
    <button
      type="button"
      data-thing={kind}
      data-selected={on ? "" : undefined}
      aria-pressed={on}
      className={`rounded-sm text-left font-[inherit] text-inherit ${block ? "block w-full" : ""} ${FOCUS}`}
      style={{ boxShadow: on ? SHEET_SELECTED_RING : undefined }}
      onClick={() => onSelect(id === undefined ? { kind } : { kind, id })}
      onDoubleClick={onEdit}
      onKeyDown={
        onEdit
          ? (event) => {
              // The first Enter selects (the button's click); on the selected text it edits.
              if (event.key === "Enter" && on) {
                event.preventDefault();
                onEdit();
              }
            }
          : undefined
      }
    >
      {children}
    </button>
  );
}

const spanOf = (part: SheetPart): CSSProperties => ({
  gridColumn: `span ${part.span} / span ${part.span}`,
});

export function ChartSheet({
  chart,
  stepId = null,
  width,
  selected,
  onSelect,
  onEditText,
  onMarkValue,
  onMarkDragEnd,
  paper = false,
  className,
}: ChartSheetProps) {
  const model = useMemo(
    () => chartSheetModel(chart, { step: stepId, width }),
    [chart, stepId, width],
  );
  const phone = model.width === "phone";
  const still = paper || prefersReducedMotion();
  const select = { selected, onSelect };
  const [edit, setEdit] = useState<TextEdit | null>(null);
  const editing = (kind: ChartSheetThing, id?: string) =>
    edit !== null && isSheetSelected(edit.selection, kind, id) ? edit : null;
  /** Starts the edit of a text, as authored; undefined when the sheet is not edited. */
  const startEdit = (
    selection: ChartSheetSelection,
    label: string,
    text: string | undefined,
  ) =>
    onEditText && onSelect && text !== undefined
      ? () => {
          onSelect(selection);
          setEdit({ selection, label, text });
        }
      : undefined;
  const editor = (now: TextEdit) => (
    <TextEditor
      key={`${now.selection.kind}:${now.selection.id ?? ""}`}
      edit={now}
      onCancel={() => setEdit(null)}
      onCommit={(text) => {
        setEdit(null);
        if (text !== now.text) onEditText?.(now.selection, text);
      }}
    />
  );
  const slot = (kind: "headline" | "subheader" | "source", label: string) =>
    startEdit({ kind }, label, chart.text[kind].text);
  const authoredText = (id: string) => {
    const part = chart.parts.find((item) => item.id === id);
    return part?.kind === "text" ? part.text : undefined;
  };
  const headlineEdit = editing("headline");
  const subheaderEdit = editing("subheader");
  const sourceEdit = editing("source");
  const chartOn = (id: string) => isSheetSelected(selected, "part", id);
  return (
    <figure
      data-part="chart-sheet"
      data-width={model.width}
      data-step={model.step ?? undefined}
      data-form={model.form.id}
      aria-label={model.name}
      className={`m-0 rounded-sm border bg-card text-card-foreground ${className ?? ""}`}
      style={{
        boxSizing: "border-box",
        width: "100%",
        maxWidth: width ? model.pixelWidth : undefined,
        padding: phone ? "20px 16px 14px" : "32px 36px 20px",
      }}
    >
      {model.headline ? (
        <h2
          data-part="chart-headline"
          className={`m-0 font-semibold text-balance ${phone ? "text-[19px] leading-6" : "text-2xl leading-[30px]"}`}
        >
          {headlineEdit ? (
            editor(headlineEdit)
          ) : (
            <Thing
              kind="headline"
              onEdit={slot("headline", "Headline")}
              {...select}
            >
              {model.headline.text}
            </Thing>
          )}
        </h2>
      ) : null}
      {model.subheader ? (
        <p
          data-part="chart-subheader"
          className="m-0 mt-1.5 text-[15px] leading-[22px]"
          style={{ color: SHEET_INK.muted }}
        >
          {subheaderEdit ? (
            editor(subheaderEdit)
          ) : (
            <Thing
              kind="subheader"
              onEdit={slot("subheader", "Subheader")}
              {...select}
            >
              {model.subheader.text}
            </Thing>
          )}
        </p>
      ) : null}
      <div
        data-part="chart-parts"
        className="grid grid-cols-12"
        style={{ gap: "22px 24px", marginTop: 22 }}
      >
        {model.parts.map((part) =>
          part.kind === "figure" ? (
            <div
              key={part.id}
              data-part="chart-figure"
              data-part-id={part.id}
              data-emphasised={part.emphasised ? "" : undefined}
              className="min-w-0"
              style={spanOf(part)}
            >
              <Thing kind="part" id={part.id} block {...select}>
                <span
                  className="block text-[28px] leading-8 font-semibold tabular-nums"
                  style={{
                    color: part.emphasised ? SHEET_INK.emphasis : undefined,
                  }}
                >
                  {part.value ?? (
                    <span aria-label="No value in this state">–</span>
                  )}
                </span>
                <span
                  className="block text-[13px] leading-[18px]"
                  style={{ color: SHEET_INK.muted }}
                >
                  {part.label}
                </span>
              </Thing>
            </div>
          ) : part.kind === "text" ? (
            <div
              key={part.id}
              data-part="chart-text"
              data-part-id={part.id}
              className="min-w-0 text-sm leading-[21px]"
              style={spanOf(part)}
            >
              {editing("part", part.id) ? (
                editor(editing("part", part.id) as TextEdit)
              ) : (
                <Thing
                  kind="part"
                  id={part.id}
                  block
                  onEdit={startEdit(
                    { kind: "part", id: part.id },
                    "Text",
                    authoredText(part.id),
                  )}
                  {...select}
                >
                  {part.text}
                </Thing>
              )}
            </div>
          ) : (
            <div
              key={part.id}
              data-part="chart-plot"
              data-part-id={part.id}
              data-selected={chartOn(part.id) ? "" : undefined}
              className="min-w-0 rounded-sm"
              style={{
                ...spanOf(part),
                boxShadow: chartOn(part.id) ? SHEET_SELECTED_RING : undefined,
              }}
            >
              {onSelect ? (
                <button
                  type="button"
                  data-thing="part"
                  aria-pressed={chartOn(part.id)}
                  className={`sr-only rounded-sm text-xs underline focus-visible:not-sr-only ${FOCUS}`}
                  onClick={() => onSelect({ kind: "part", id: part.id })}
                >
                  Select the chart
                </button>
              ) : null}
              <Suspense
                fallback={
                  <div
                    data-part="chart-plot-loading"
                    aria-hidden="true"
                    style={{ minHeight: 160 }}
                  />
                }
              >
                <ChartSheetPlot
                  model={model}
                  still={still}
                  selected={selected}
                  onSelect={onSelect}
                  interactive={!paper}
                  onMarkValue={onMarkValue}
                  onMarkDragEnd={onMarkDragEnd}
                />
              </Suspense>
            </div>
          ),
        )}
      </div>
      {model.source ? (
        <figcaption
          data-part="chart-source"
          className="border-t text-xs leading-4"
          style={{ marginTop: 16, paddingTop: 10, color: SHEET_INK.muted }}
        >
          {sourceEdit ? (
            editor(sourceEdit)
          ) : (
            <Thing
              kind="source"
              onEdit={slot("source", "Source line")}
              {...select}
            >
              {model.source.text}
            </Thing>
          )}
        </figcaption>
      ) : null}
    </figure>
  );
}

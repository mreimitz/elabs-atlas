/**
 * DG-555: the chart sheet, the drawing of a chart of the chart format, version 1
 * (docs/chart-format.md): its headline, subheader and source with the placeholders filled, its
 * parts on a grid of twelve columns, and the chart with its panels, marks and emphasis, at one
 * step of the walkthrough and one width. DG-562: up to six parts in up to three rows, among them
 * more than one chart (a small chart draws one series, low); the frame texts (note, byline,
 * data download, logo), selectable on the chart while it is edited, and a "Hidden:" line that
 * selects a text switched off; a placement may hide the headline and the subheader
 * (`hideHeading`). The parts are tied together (`chart-sheet-linked.tsx`): one colour per
 * series with one colour key, a series a reader highlights in every part, and a point hovered in
 * one chart part shown in the others and in the key figures.
 *
 * Thin by design: `chart-sheet-model.mjs` works out everything that is drawn, and this file
 * lays it out. The chart itself (`chart-sheet-plot.tsx`) holds the chart library and is loaded
 * lazily, so the library stays out of the main bundle.
 *
 * Editing (all optional, given by the chart editor): `onSelect` makes every thing a button;
 * `onEditText` lets a double click (or Enter on the selected text) edit a text in place, as
 * authored, with its placeholders; `onMarkValue` lets a reference line be dragged; `arrange`
 * puts the editor's plus, handles and dividers on the grid of the parts (DG-562).
 *
 * Accessibility: the sheet is a `figure` named by its filled headline; each panel is named by
 * its title and carries a text alternative; a selectable thing is a button; the emphasised
 * panel and figure are never told by colour alone.
 */
import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { prefersReducedMotion } from "../motion";
import { isCardChart, type Chart } from "../spec/chart-source.mjs";
import {
  chartSheetModel,
  sheetFiguresAt,
  type ChartSheetModel,
  type SheetPart,
  type SheetWidth,
} from "./chart-sheet-model.mjs";
import {
  HiddenTexts,
  SheetDescription,
  SheetFooter,
} from "./chart-sheet-frame";
import { SheetColourKey, SheetFigure } from "./chart-sheet-linked";
import {
  DIMMABLE,
  focusMark,
  isSheetSelected,
  SHEET_INK,
  SHEET_SELECTED_RING,
  type ChartSheetSelection,
  type ChartSheetThing,
} from "./chart-sheet-shared";
import { SHEET_FOCUS, SheetThing as Thing } from "./chart-sheet-thing";
import { useSheetWidth } from "./use-sheet-width";

export type { ChartSheetSelection, ChartSheetThing, SheetWidth };

/** The chart library's chunk, loaded once; a caller may start the load early. */
let plotLoad: Promise<typeof import("./chart-sheet-plot")> | null = null;
export const loadChartSheetPlot = () =>
  (plotLoad ??= import("./chart-sheet-plot"));
const ChartSheetPlot = lazy(loadChartSheetPlot);

/** The card sheet's chunk (it holds the chart package too), loaded once. */
let cardLoad: Promise<typeof import("./chart-card-sheet")> | null = null;
export const loadChartCardSheet = () =>
  (cardLoad ??= import("./chart-card-sheet"));
const ChartCardSheet = lazy(() =>
  loadChartCardSheet().then((module) => ({ default: module.ChartCardSheet })),
);

export interface ChartSheetProps {
  /** A valid chart, as `loadChart` returns it. */
  chart: Chart;
  /** The step of the walkthrough to draw; the chart as authored when absent. */
  stepId?: string | null;
  /**
   * The preview width: the sheet is laid out for it and is no wider. Absent: the sheet is as
   * wide as its container and laid out for that width (`use-sheet-width.ts`).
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
  /** The placement hides the headline and the subheader for this place only (DG-562). */
  hideHeading?: boolean;
  /**
   * DG-562: the chart editor's controls that arrange the parts (`chart-editor-arrange.tsx`),
   * placed on the same grid as the parts. Only the editor gives them, at the full width.
   */
  arrange?: ReactNode;
  /** Drawn for paper (print, PDF): nothing animates and nothing follows the pointer. */
  paper?: boolean;
  className?: string;
}

const FOCUS = SHEET_FOCUS;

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

/** The columns of a part; one that starts a row (a narrow size) starts at the first column. */
const spanOf = (part: SheetPart): CSSProperties => ({
  gridColumn: `${part.start ? 1 : `span ${part.span}`} / span ${part.span}`,
});

/**
 * The sheet of a chart. A key-figure card chart (DG-562) is drawn by the card sheet, in the
 * same frame; its texts and cards are selected here and edited in the inspector.
 */
export function ChartSheet(props: ChartSheetProps) {
  const { chart } = props;
  if (!isCardChart(chart)) return <DrawnChartSheet {...props} />;
  return (
    <Suspense
      fallback={
        <div
          data-part="chart-sheet-loading"
          aria-hidden="true"
          style={{ minHeight: 240 }}
        />
      }
    >
      <ChartCardSheet
        chart={chart}
        stepId={props.stepId}
        width={props.width}
        selected={props.selected}
        onSelect={props.onSelect}
        hideHeading={props.hideHeading}
        paper={props.paper}
        className={props.className}
      />
    </Suspense>
  );
}

function DrawnChartSheet({
  chart,
  stepId = null,
  width,
  selected,
  onSelect,
  onEditText,
  onMarkValue,
  onMarkDragEnd,
  hideHeading = false,
  arrange,
  paper = false,
  className,
}: ChartSheetProps) {
  // DG-562: the series a reader highlighted, at the step it was picked: a step says itself what
  // stands out.
  const [picked, setPicked] = useState<{
    step: string | null;
    key: string;
  } | null>(null);
  const highlight =
    picked && picked.step === stepId && !paper && !onSelect ? picked.key : null;
  const toggle = useCallback(
    (key: string) =>
      setPicked((now) =>
        now?.key === key && now.step === stepId ? null : { step: stepId, key },
      ),
    [stepId],
  );
  const [sheetRef, size] = useSheetWidth(width);
  const model = useMemo(
    () =>
      chartSheetModel(chart, {
        step: stepId,
        width: size,
        heading: !hideHeading,
        highlight,
      }),
    [chart, stepId, size, hideHeading, highlight],
  );
  // DG-562: the point hovered in one chart part, by its x value, for the other parts.
  const [pointed, setPointed] = useState<{
    part: string;
    x: string | number;
  } | null>(null);
  const onHoverX = useCallback(
    (part: string, x: string | number | null) =>
      setPointed((now) =>
        x === null
          ? now?.part === part
            ? null
            : now
          : now?.part === part && now.x === x
            ? now
            : { part, x },
      ),
    [],
  );
  const sharesHover = model.sharesHover && !paper;
  const at = useMemo(
    () =>
      pointed && sharesHover ? sheetFiguresAt(chart, model, pointed.x) : null,
    [chart, model, pointed, sharesHover],
  );
  // Each chart part draws its own view: the chart, or a small chart of its own (DG-562).
  const partModels = useMemo(() => {
    const out = new Map<string, ChartSheetModel>();
    for (const part of model.parts)
      if (part.kind === "chart")
        out.set(
          part.id,
          part.view.plot === model.plot && part.height === "medium"
            ? model
            : {
                ...model,
                form: part.view.form,
                plot: part.view.plot,
                rowHeight: part.height,
              },
        );
    return out;
  }, [model]);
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
  const slot = (
    kind: "headline" | "subheader" | "source" | "note" | "byline",
    label: string,
  ) => startEdit({ kind }, label, chart.text[kind].text);
  const authoredText = (id: string) => {
    const part = chart.parts.find((item) => item.id === id);
    return part?.kind === "text" ? part.text : undefined;
  };
  const headlineEdit = editing("headline");
  const subheaderEdit = editing("subheader");
  const sourceEdit = editing("source");
  const noteEdit = editing("note");
  const bylineEdit = editing("byline");
  const sourceNode: ReactNode = !model.source ? null : sourceEdit ? (
    editor(sourceEdit)
  ) : (
    <Thing kind="source" onEdit={slot("source", "Source line")} {...select}>
      {model.source.text}
    </Thing>
  );
  const bylineNode: ReactNode = !model.byline ? null : bylineEdit ? (
    editor(bylineEdit)
  ) : (
    <Thing kind="byline" onEdit={slot("byline", "Byline")} {...select}>
      {model.byline.text}
    </Thing>
  );
  const chartOn = (id: string) => isSheetSelected(selected, "part", id);
  return (
    <figure
      ref={sheetRef}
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
      <SheetDescription text={model.description?.text} />
      {model.linked?.keyLine ? (
        <SheetColourKey
          linked={model.linked}
          onToggle={paper ? undefined : toggle}
          {...select}
        />
      ) : null}
      <div
        data-part="chart-parts"
        className={
          arrange
            ? "group/arrange relative grid grid-cols-12"
            : "grid grid-cols-12"
        }
        style={{
          gap: phone ? "20px 12px" : "22px 24px",
          marginTop:
            model.headline || model.subheader || model.linked?.keyLine ? 22 : 0,
        }}
      >
        {model.parts.map((part) =>
          part.kind === "figure" ? (
            <div
              key={part.id}
              data-part="chart-figure"
              data-part-id={part.id}
              data-emphasised={part.emphasised ? "" : undefined}
              {...focusMark(model.focus, part.id)}
              className={`min-w-0 ${DIMMABLE}`}
              style={spanOf(part)}
            >
              <SheetFigure
                part={part}
                at={at?.get(part.id) ?? null}
                highlight={highlight}
                onToggle={paper ? undefined : toggle}
                {...select}
              />
            </div>
          ) : part.kind === "text" ? (
            <div
              key={part.id}
              data-part="chart-text"
              data-part-id={part.id}
              {...focusMark(model.focus, part.id)}
              className={`min-w-0 text-sm leading-[21px] ${DIMMABLE}`}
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
              data-small={part.small ? "" : undefined}
              data-series={part.series ?? undefined}
              data-selected={chartOn(part.id) ? "" : undefined}
              {...focusMark(model.focus, part.id)}
              className={`min-w-0 rounded-sm ${DIMMABLE}`}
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
                  model={partModels.get(part.id) ?? model}
                  still={still}
                  selected={selected}
                  onSelect={onSelect}
                  interactive={!paper}
                  onMarkValue={onMarkValue}
                  onMarkDragEnd={onMarkDragEnd}
                  partId={part.id}
                  linkedX={
                    pointed && pointed.part !== part.id ? pointed.x : null
                  }
                  onHoverX={sharesHover ? onHoverX : undefined}
                />
              </Suspense>
            </div>
          ),
        )}
        {arrange}
      </div>
      {model.note ? (
        <p data-part="chart-note" className="m-0 mt-4 text-sm leading-[21px]">
          {noteEdit ? (
            editor(noteEdit)
          ) : (
            <Thing kind="note" onEdit={slot("note", "Note")} {...select}>
              {model.note.text}
            </Thing>
          )}
        </p>
      ) : null}
      <SheetFooter
        chart={chart}
        source={sourceNode}
        byline={bylineNode}
        download={model.download}
        logo={model.logo}
        paper={paper}
        {...select}
      />
      <HiddenTexts chart={chart} {...select} />
    </figure>
  );
}

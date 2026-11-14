/**
 * DG-162: a brand block (`:::hero`, `:::chart`, `:::datatable`) inside the visual editor: the
 * block drawn live, exactly as the page and print draw it (`../blocks/brand-block-views.tsx`).
 * Each change of its attributes or its body (the CSV, or a hero's picture, lead and links) is
 * written to the node at once, so it reaches the Markdown and the undo history like any other
 * edit; the drawing follows the form as it is typed.
 *
 * DG-193: the block carries no label bar. A hero's and a data table's form (`BrandBlockForm`)
 * is shown by the Block panel, opened from the block handle's Edit; a read-only editor shows the
 * drawing only.
 *
 * DG-176: a chart's Edit (the block handle's, DG-193: `requestBlockEdit`) opens the chart editor
 * modal (`chart-editor-dialog.tsx`); the modal hands back the attributes and the body (the design
 * head above a `---` line, then the CSV), written to the node as one change.
 *
 * Owner request 2026-10-21: a chart has two handles, its side edge (width) and its bottom edge
 * (height). A drag previews the size and writes `width` / `height` once, on release, so it is
 * one undo step; arrow keys on a focused handle change it in steps.
 */
import { useNodeViewContext } from "@prosemirror-adapter/react";
import { Checkbox, Input, Label, Textarea, cn } from "@elabs-ai/components-ui";
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { frameStyles } from "../../managed/figures/framing";
import { ImageSrcContext } from "./image-view";
import {
  brandBlockModel,
  isBrandBlockName,
  type BrandBlockName,
} from "../blocks/brand-blocks";
import { BrandBlockView } from "../blocks/brand-block-views";
import {
  BLOCK_EDIT_EVENT,
  type BlockEditDetail,
  type BlockEditStart,
} from "../block-edit";
import { forgetFreshChart, isFreshChart } from "../blocks/fresh-charts";
import { chartIdsIn, withChartId } from "../engine/chart-ids";
import {
  CHART_SIZE_LIMITS,
  ChartEditorDialog,
  chartSizeAttributes,
} from "./chart-editor-dialog";

export const BRAND_BLOCK_EDITOR_LABELS = {
  edit: "Edit",
  editChart: "Edit chart",
  done: "Done",
  title: "Title",
  subtitle: "Subtitle",
  caption: "Caption",
  rows: "Rows per page",
  sortable: "Readers can sort the columns",
  heroBody: "Picture, lead and links",
  heroHint:
    "A picture line ![text](asset:…), then the lead text, then links such as [Read more](https://…).",
  csvBody: "Data (CSV)",
  csvHint:
    "A header line, then one line per record, fields separated by commas.",
  resizeWidth: "Chart width: drag, or use the arrow keys",
  resizeHeight: "Chart height: drag, or use the arrow keys",
} as const;

const L = BRAND_BLOCK_EDITOR_LABELS;

type ChartAlign = "left" | "center" | "right";
interface ChartSize {
  width: string;
  height: string;
  align: ChartAlign;
}

const sizeOf = (attributes: Record<string, string>): ChartSize => ({
  width: attributes.width ?? "",
  height: attributes.height ?? "",
  align:
    attributes.align === "center" || attributes.align === "right"
      ? attributes.align
      : "left",
});

const clamp = (value: number, [low, high]: readonly [number, number]) =>
  Math.min(high, Math.max(low, value));

/**
 * Owner request 2026-10-21: a chart's width after its side handle moved `dx` pixels in a text
 * column `column` pixels wide, from `start` pixels: a whole percentage, empty at full width. A
 * centred chart grows on both sides, so its edge follows the pointer at twice the change; a chart
 * on the right is dragged at its left edge.
 */
export function draggedChartWidth(
  start: number,
  dx: number,
  column: number,
  align: ChartAlign,
): string {
  const delta = align === "center" ? 2 * dx : align === "right" ? -dx : dx;
  const percent = clamp(
    Math.round(((start + delta) / Math.max(1, column)) * 100),
    CHART_SIZE_LIMITS.width,
  );
  return percent === 100 ? "" : `${percent}%`;
}

/** Owner request 2026-10-21: a chart's height after its bottom handle moved `dy` pixels. */
export function draggedChartHeight(start: number, dy: number): string {
  return String(
    clamp(Math.round((start + dy) / 10) * 10, CHART_SIZE_LIMITS.height),
  );
}

/** The drawn height of a chart's plot: its tallest SVG, else the drawing's own box. */
function drawnHeight(frame: HTMLElement): number {
  const drawing = frame.querySelector<HTMLElement>(
    '[data-part="chart-drawing"], [data-chart-svg]',
  );
  let tallest = 0;
  for (const svg of drawing?.querySelectorAll("svg") ?? [])
    tallest = Math.max(tallest, svg.getBoundingClientRect().height);
  return Math.round(tallest || drawing?.getBoundingClientRect().height || 320);
}

/** Events inside these are the form's (or a control's), never the editor's. */
export const BRAND_BLOCK_OWN_EVENTS =
  "[data-atlas-block-form], button, a, input, select, textarea";

/** Whether an editor event belongs to a brand block's own form or controls. */
export function brandBlockStopEvent(event: Event): boolean {
  const target = event.target as Element | null;
  return target?.closest?.(BRAND_BLOCK_OWN_EVENTS) != null;
}

/** The attributes with `key` set to `value`, or removed when `value` is empty and `drop` is set. */
export function withAttribute(
  attributes: Record<string, string>,
  key: string,
  value: string,
  drop: boolean,
): Record<string, string> {
  if (drop && value === "") {
    if (!(key in attributes)) return attributes;
    const next = { ...attributes };
    delete next[key];
    return next;
  }
  // Writing over an existing key keeps its place, so the line keeps its written order.
  return { ...attributes, [key]: value };
}

interface Draft {
  attributes: Record<string, string>;
  body: string;
}

function Field({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-caption">
        {label}
      </Label>
      {children}
    </div>
  );
}

/** DG-193: a brand block's fields, as the Block panel's tabs list them. */
export type BrandBlockField = "text" | "body" | "table";

export interface BrandBlockDraft {
  attributes: Record<string, string>;
  body: string;
}

/**
 * DG-193: the form of a hero (title, subtitle, its picture, lead and links) or a data table
 * (caption and CSV; rows per page and sorting as `table`); `fields` picks which.
 */
export function BrandBlockForm({
  name,
  value,
  onChange,
  fields = ["text", "body", "table"],
}: {
  name: "hero" | "datatable";
  value: BrandBlockDraft;
  onChange(next: BrandBlockDraft): void;
  fields?: readonly BrandBlockField[];
}) {
  const id = useId();
  const setAttribute = (key: string, text: string, drop = true) =>
    onChange({
      ...value,
      attributes: withAttribute(value.attributes, key, text, drop),
    });
  const text = (key: string, label: string, required = false) => (
    <Field id={`${id}-${key}`} label={label}>
      <Input
        id={`${id}-${key}`}
        value={value.attributes[key] ?? ""}
        onChange={(event) =>
          setAttribute(key, event.currentTarget.value, !required)
        }
      />
    </Field>
  );
  return (
    <div data-atlas-block-form="" className="flex flex-col gap-3">
      {fields.includes("text") ? (
        name === "hero" ? (
          <>
            {text("title", L.title, true)}
            {text("subtitle", L.subtitle)}
          </>
        ) : (
          text("caption", L.caption)
        )
      ) : null}
      {fields.includes("table") && name === "datatable" ? (
        <>
          <Field id={`${id}-rows`} label={L.rows}>
            <Input
              id={`${id}-rows`}
              type="number"
              min={1}
              max={100}
              value={value.attributes.rows ?? ""}
              onChange={(event) =>
                setAttribute("rows", event.currentTarget.value)
              }
            />
          </Field>
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${id}-sortable`}
              checked={value.attributes.sortable !== "false"}
              onCheckedChange={(checked) =>
                setAttribute("sortable", checked === true ? "" : "false")
              }
            />
            <Label htmlFor={`${id}-sortable`} className="font-normal">
              {L.sortable}
            </Label>
          </div>
        </>
      ) : null}
      {fields.includes("body") ? (
        <Field
          id={`${id}-body`}
          label={name === "hero" ? L.heroBody : L.csvBody}
        >
          <Textarea
            id={`${id}-body`}
            value={value.body}
            rows={Math.min(12, Math.max(4, value.body.split("\n").length))}
            spellCheck={name === "hero"}
            aria-describedby={`${id}-hint`}
            className="font-mono text-caption"
            onChange={(event) =>
              onChange({ ...value, body: event.currentTarget.value })
            }
          />
          <span
            id={`${id}-hint`}
            className="text-caption text-muted-foreground"
          >
            {name === "hero" ? L.heroHint : L.csvHint}
          </span>
        </Field>
      ) : null}
    </div>
  );
}

/** One shared empty value, so a node without attributes does not reset the form each render. */
const NO_ATTRIBUTES: Record<string, string> = Object.freeze({});

export function BrandBlockEditorView() {
  const { node, setAttrs, selected, view, getPos } = useNodeViewContext();
  const resolve = useContext(ImageSrcContext);
  const name = String(node.attrs.name);
  const attributes = (node.attrs.attributes ?? NO_ATTRIBUTES) as Record<
    string,
    string
  >;
  const body = String(node.attrs.body ?? "");
  // DG-196: a chart just inserted from the menu opens its editor at once, in its insert mode.
  const [inserting, setInserting] = useState(() => isFreshChart(node));
  const [chartOpen, setChartOpen] = useState(inserting);
  // DG-194: the node toolbar's Caption on opens the editor on its caption field.
  const [chartStart, setChartStart] = useState<BlockEditStart | undefined>();
  // Whether the open editor has written the chart yet (Apply): Cancel then keeps it.
  const appliedInEditor = useRef(false);
  const root = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<Draft>({ attributes, body });
  // A chart's size while one of its handles is dragged; written on release.
  const [resizing, setResizing] = useState<ChartSize | null>(null);
  const frame = useRef<HTMLDivElement | null>(null);
  // What this view last wrote: a node change that is not it (an undo) resets the form.
  const written = useRef<Draft>({ attributes, body });
  useEffect(() => {
    if (
      written.current.attributes === attributes &&
      written.current.body === body
    )
      return;
    written.current = { attributes, body };
    setDraft({ attributes, body });
  }, [attributes, body]);
  const editable = view.editable;
  const kind: BrandBlockName = isBrandBlockName(name) ? name : "chart";
  // DG-193: the block handle's Edit asks a chart to open its editor.
  useEffect(() => {
    const element = root.current;
    if (!element || kind !== "chart" || !editable) return;
    const open = (event: Event) => {
      setChartStart((event as CustomEvent<BlockEditDetail>).detail?.start);
      setChartOpen(true);
    };
    element.addEventListener(BLOCK_EDIT_EVENT, open);
    return () => element.removeEventListener(BLOCK_EDIT_EVENT, open);
  }, [kind, editable]);
  const model = useMemo(
    () =>
      brandBlockModel(
        kind,
        resizing
          ? chartSizeAttributes(draft.attributes, resizing)
          : draft.attributes,
        draft.body,
      ),
    [kind, draft, resizing],
  );
  const closeChart = () => {
    forgetFreshChart(node);
    appliedInEditor.current = false;
    setInserting(false);
    setChartOpen(false);
  };
  const write = (edited: Draft) => {
    // DG-268: an edited chart without a hidden name gets one.
    const next =
      kind === "chart"
        ? {
            ...edited,
            attributes: withChartId(
              edited.attributes,
              chartIdsIn(view.state.doc),
            ),
          }
        : edited;
    written.current = next;
    setDraft(next);
    setAttrs({ attributes: next.attributes, body: next.body });
  };
  const resizable = kind === "chart" && editable && model.kind === "chart";
  const writeSize = (size: ChartSize) =>
    write({
      ...draft,
      attributes: chartSizeAttributes(draft.attributes, size),
    });
  const startResize = (
    axis: "width" | "height",
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    const box = frame.current;
    if (!box || event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const from = sizeOf(draft.attributes);
    const startWidth = box.getBoundingClientRect().width;
    const column = box.parentElement?.clientWidth ?? startWidth;
    const startHeight =
      model.kind === "chart" && model.height ? model.height : drawnHeight(box);
    const { clientX, clientY } = event;
    let size = from;
    const move = (e: PointerEvent) => {
      size =
        axis === "width"
          ? {
              ...from,
              width: draggedChartWidth(
                startWidth,
                e.clientX - clientX,
                column,
                from.align,
              ),
            }
          : {
              ...from,
              height: draggedChartHeight(startHeight, e.clientY - clientY),
            };
      setResizing(size);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      setResizing(null);
      if (size !== from) writeSize(size);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };
  const keyResize = (
    axis: "width" | "height",
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) => {
    const box = frame.current;
    if (!box) return;
    const from = sizeOf(draft.attributes);
    const step =
      axis === "width"
        ? { ArrowRight: 1, ArrowLeft: -1 }[event.key]
        : { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const column = box.parentElement?.clientWidth ?? 1;
    if (axis === "width") {
      const now = box.getBoundingClientRect().width;
      const percent = Math.round((now / Math.max(1, column)) * 100);
      const next = clamp(
        Math.round(percent / 5) * 5 + step * 5,
        CHART_SIZE_LIMITS.width,
      );
      writeSize({ ...from, width: next === 100 ? "" : `${next}%` });
    } else {
      const now =
        model.kind === "chart" && model.height
          ? model.height
          : drawnHeight(box);
      writeSize({ ...from, height: draggedChartHeight(now, step * 10) });
    }
  };
  const picture =
    model.kind === "hero" && model.picture ? (
      <img
        src={resolve ? resolve(model.picture.src) : model.picture.src}
        alt={model.picture.alt}
        data-written-src={model.picture.src}
        draggable={false}
        className="h-auto max-w-full"
      />
    ) : undefined;
  return (
    <div
      ref={root}
      data-slot="atlas-brand-block"
      data-directive={name}
      data-selected={selected || undefined}
      contentEditable={false}
      className={cn(
        "atlas-directive my-2 flex flex-col gap-3 rounded-md",
        selected && "ring-2 ring-ring ring-offset-2",
      )}
    >
      {kind === "chart" && editable ? (
        <ChartEditorDialog
          open={chartOpen}
          mode={inserting ? "insert" : "edit"}
          value={draft}
          start={chartStart}
          onClose={() => {
            // DG-196: a chart inserted and never applied is taken out again, as if never
            // inserted (Insert chart is what puts it in the page).
            if (inserting && !appliedInEditor.current) {
              const at = getPos();
              if (typeof at === "number")
                view.dispatch(view.state.tr.delete(at, at + node.nodeSize));
            }
            closeChart();
          }}
          onApply={(next, keepOpen) => {
            write(next);
            appliedInEditor.current = true;
            if (!keepOpen) closeChart();
          }}
        />
      ) : null}
      {resizable && model.kind === "chart" ? (
        // The frame takes the chart's width and place, so the handles sit on its edges.
        <div
          ref={frame}
          data-slot="chart-resize-frame"
          data-resizing={resizing ? "" : undefined}
          className="group/chart relative"
          style={frameStyles(model.framing).box}
        >
          <BrandBlockView
            model={{ ...model, framing: { align: "left" } }}
            picture={picture}
          />
          <button
            type="button"
            data-resize="width"
            aria-label={L.resizeWidth}
            onPointerDown={(event) => startResize("width", event)}
            onKeyDown={(event) => keyResize("width", event)}
            className={cn(
              "focus-ring absolute top-1/2 h-10 w-2 -translate-y-1/2 cursor-ew-resize rounded-full bg-primary opacity-0 transition-opacity group-hover/chart:opacity-100 focus-visible:opacity-100",
              model.framing.align === "right" ? "-left-1" : "-right-1",
              (selected || resizing) && "opacity-100",
            )}
          />
          <button
            type="button"
            data-resize="height"
            aria-label={L.resizeHeight}
            onPointerDown={(event) => startResize("height", event)}
            onKeyDown={(event) => keyResize("height", event)}
            className={cn(
              "focus-ring absolute -bottom-1 left-1/2 h-2 w-10 -translate-x-1/2 cursor-ns-resize rounded-full bg-primary opacity-0 transition-opacity group-hover/chart:opacity-100 focus-visible:opacity-100",
              (selected || resizing) && "opacity-100",
            )}
          />
        </div>
      ) : (
        <BrandBlockView model={model} picture={picture} />
      )}
    </div>
  );
}

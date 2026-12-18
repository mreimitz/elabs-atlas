/**
 * DG-556: the toolbar beside the part of a chart that is selected: its most used actions, where
 * the author is looking. The inspector holds every setting; a tool that needs typing (a name, a
 * note's text, an axis title) goes to its field there, and a text of the frame is typed in place.
 *
 * It is the document editor's floating toolbar, placed at the selected thing: a text or a part is
 * its own anchor, a mark, a series or an axis has one in the drawing (`chart-plot-overlay.tsx`).
 */
import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import {
  BookOpen,
  EyeOff,
  ListPlus,
  LocateFixed,
  MessageSquarePlus,
  Minus,
  Pencil,
  RectangleHorizontal,
  SlidersHorizontal,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { FloatingToolbar } from "../document-editor/toolbar/floating-toolbar";
import type { ToolGroup, ToolSpec } from "../document-editor/toolbar/tools";
import { isCardChart } from "../spec/chart-card-source.mjs";
import { CHART_LIMITS, setsValuesApart } from "../spec/chart-schema.mjs";
import type { Chart, ChartMark, EmphasisPick } from "../spec/chart-source.mjs";
import {
  chartSeries,
  markKinds,
  stepShowsData,
} from "../spec/chart-values.mjs";
import {
  designAxisOptions,
  designValue,
  type DesignAxis,
} from "./chart-design-options.mjs";
import * as edits from "./chart-edit.mjs";
import type { ApplyEdit } from "./chart-editor-inspector";
import {
  readValueSelection,
  type ChartSheetSelection,
} from "./chart-sheet-shared";

export interface ChartToolbarContext {
  chart: Chart;
  selection: ChartSheetSelection;
  stepId: string | null;
  apply: ApplyEdit;
  onSelect: (selection: ChartSheetSelection | null) => void;
  /** Adds a mark, selects it and opens its text. */
  onAddMark: (kind: ChartMark["kind"], fields?: edits.MarkPatch) => void;
  /** Puts the focus into a setting of the selected thing. */
  onField: (setting: string) => void;
  /** Types the selected text where it stands. */
  onType: () => void;
  /** A narrow size is arranged: a part is hidden there, never removed. */
  narrow: boolean;
}
type Tool = ToolSpec<ChartToolbarContext>;

// DG-563: a target per row has no tool on the chart; it is added from the inspector, which
// asks for its column.
const MARK_TOOLS: Readonly<
  Record<
    Exclude<ChartMark["kind"], "target">,
    { label: string; icon: LucideIcon }
  >
> = {
  "reference-line": { label: "Add line", icon: Minus },
  range: { label: "Add range", icon: RectangleHorizontal },
  note: { label: "Add note", icon: MessageSquarePlus },
};

const button = (
  id: string,
  label: string,
  icon: LucideIcon,
  run: (context: ChartToolbarContext) => void,
  shortcut?: string,
): Tool => ({ id, label, icon, kind: "button", run, shortcut });

/** One series in its colour, every other one grey. */
const story = (key: string): Tool => {
  const isActive = ({ chart, stepId }: ChartToolbarContext) => {
    const { emphasis } = edits.shownState(chart, stepId);
    const [only, ...more] = emphasis.picks ?? [];
    return (
      emphasis.mode === "pick" &&
      (emphasis.pick === key ||
        (more.length === 0 && only?.series === key && only.x === null))
    );
  };
  return {
    id: "story",
    label: "Make this the story",
    icon: BookOpen,
    kind: "toggle",
    isActive,
    run: (context) =>
      context.apply((now) =>
        edits.showEmphasis(
          now,
          context.stepId,
          isActive({ ...context, chart: now })
            ? { mode: "off" }
            : { mode: "pick", pick: key },
        ),
      ),
  };
};

/** DG-563: what the story sets apart now, as picks; none when it follows a rule or is off. */
function storyPicks({ chart, stepId }: ChartToolbarContext): EmphasisPick[] {
  const { emphasis } = edits.shownState(chart, stepId);
  if (emphasis.mode !== "pick") return [];
  return (
    emphasis.picks ??
    (emphasis.pick === null ? [] : [{ series: emphasis.pick, x: null }])
  );
}
const samePick = (a: EmphasisPick, b: EmphasisPick) =>
  a.series === b.series && String(a.x) === String(b.x);

/**
 * DG-563: one value as the story, or one more value in it. A chart of one series names the x
 * value alone; the series is the only one there is.
 */
function valueStory(chart: Chart, series: string, x: string | number): Tool[] {
  const pick: EmphasisPick = {
    series: chartSeries(chart).length > 1 ? series : null,
    x,
  };
  const set = (context: ChartToolbarContext, picks: EmphasisPick[]) =>
    context.apply((now) =>
      edits.showEmphasis(
        now,
        context.stepId,
        picks.length === 0 ? { mode: "off" } : { mode: "pick", picks },
      ),
    );
  const holds = (context: ChartToolbarContext) =>
    storyPicks(context).some((item) => samePick(item, pick));
  return [
    {
      id: "story",
      label: "Make this the story",
      icon: BookOpen,
      kind: "toggle",
      isActive: holds,
      run: (context) =>
        set(
          context,
          holds(context)
            ? storyPicks(context).filter((item) => !samePick(item, pick))
            : [pick],
        ),
    },
    {
      // Shown only while something else is the story: the toggle alone would replace it.
      id: "story-add",
      label: "Add to the story",
      icon: ListPlus,
      kind: "button",
      isShown: (context) => {
        const picks = storyPicks(context);
        return (
          picks.length > 0 &&
          picks.length < CHART_LIMITS.picks &&
          !picks.some((item) => samePick(item, pick))
        );
      },
      run: (context) => set(context, [...storyPicks(context), pick]),
    },
  ];
}

const remove = (
  edit: (chart: Chart) => ReturnType<typeof edits.removeMark>,
): Tool =>
  button(
    "remove",
    "Remove",
    Trash2,
    ({ apply, onSelect }) => {
      if (!apply(edit)) onSelect(null);
    },
    "Delete",
  );

/** Whether one series can be set apart: the form draws several and reads the emphasis. */
const hasStory = (chart: Chart) =>
  !isCardChart(chart) &&
  stepShowsData(chart.form) &&
  chartSeries(chart).length > 1;

/** The tools of the selected thing; none for a thing the inspector alone edits. */
export function chartTools(
  chart: Chart,
  selection: ChartSheetSelection,
  narrow: boolean,
): Tool[] {
  const { kind, id } = selection;
  if (
    kind === "headline" ||
    kind === "subheader" ||
    kind === "source" ||
    kind === "note" ||
    kind === "byline"
  )
    return [
      button("edit", "Edit text", Pencil, ({ onType }) => onType(), "Enter"),
      hide(kind),
    ];
  if (kind === "download" || kind === "logo") return [hide(kind)];
  if (id === undefined) return [];
  if (kind === "mark") {
    const mark = chart.marks.find((item) => item.id === id);
    if (!mark) return [];
    return [
      button("edit", "Edit text", Pencil, ({ onField }) =>
        onField(mark.kind === "note" ? "Text" : "Label"),
      ),
      ...(mark.kind === "note" && mark.textAt
        ? [
            button("place", "Automatic place", LocateFixed, ({ apply }) =>
              apply((now) => edits.setMark(now, id, { textAt: null })),
            ),
          ]
        : []),
      remove((now) => edits.removeMark(now, id)),
    ];
  }
  if (kind === "series") {
    const byColumn =
      chart.encoding.series === null &&
      chart.data.columns.some((column) => column.key === id);
    return [
      ...(hasStory(chart) ? [story(id)] : []),
      ...(byColumn
        ? [button("rename", "Rename", Pencil, ({ onField }) => onField("Name"))]
        : []),
      ...(markKinds(chart.form).includes("note")
        ? [
            button(
              "note",
              MARK_TOOLS.note.label,
              MARK_TOOLS.note.icon,
              (context) => {
                const point = edits.lastShownPoint(
                  context.chart,
                  context.stepId,
                  id,
                );
                context.onAddMark(
                  "note",
                  point ? { at: { x: point.x, series: id } } : {},
                );
              },
            ),
          ]
        : []),
    ];
  }
  if (kind === "value") {
    const value = readValueSelection(id);
    if (!value || !isSeries(chart, value.series)) return [];
    return [
      ...(!isCardChart(chart) && setsValuesApart(chart.form)
        ? valueStory(chart, value.series, value.x)
        : []),
      ...(markKinds(chart.form).includes("note")
        ? [
            button(
              "note",
              MARK_TOOLS.note.label,
              MARK_TOOLS.note.icon,
              ({ onAddMark }) =>
                onAddMark("note", {
                  at: { x: value.x, series: value.series },
                }),
            ),
          ]
        : []),
    ];
  }
  if (kind === "panel")
    return hasStory(chart) && isSeries(chart, id) ? [story(id)] : [];
  if (kind === "axis")
    return designAxisOptions(chart, id as DesignAxis).map((option): Tool =>
      option.kind === "choice"
        ? {
            id: option.id,
            label: option.label,
            icon: SlidersHorizontal,
            kind: "select",
            choices: (option.choices ?? []).map((choice) => ({
              id: choice.id,
              label: choice.label,
              isActive: (context) =>
                JSON.stringify(designValue(context.chart, option)) ===
                JSON.stringify(choice.value),
              run: ({ apply }) =>
                apply((now) => edits.setDesign(now, option.path, choice.value)),
            })),
          }
        : button(option.id, option.label, Pencil, ({ onField }) =>
            onField(option.label),
          ),
    );
  if (kind === "part") {
    const part = chart.parts.find((item) => item.id === id);
    if (!part) return [];
    if (part.kind === "chart")
      return isCardChart(chart) || ("form" in part && part.form)
        ? []
        : markKinds(chart.form).flatMap((mark) =>
            mark === "target"
              ? []
              : button(
                  `add-${mark}`,
                  MARK_TOOLS[mark].label,
                  MARK_TOOLS[mark].icon,
                  ({ onAddMark }) => onAddMark(mark),
                ),
          );
    return [
      ...(part.kind === "text"
        ? [button("edit", "Edit text", Pencil, ({ onType }) => onType())]
        : []),
      ...(narrow ? [] : [remove((now) => edits.removePart(now, id))]),
    ];
  }
  return [];
}

const isSeries = (chart: Chart, key: string) =>
  chartSeries(chart).some((item) => item.key === key);

const hide = (slot: Parameters<typeof edits.setTextShown>[1]): Tool =>
  button("hide", "Hide", EyeOff, ({ apply, onSelect }) => {
    if (!apply((now) => edits.setTextShown(now, slot, false))) onSelect(null);
  });

/** Where the selected thing stands on the sheet; a thing drawn in several panels: where clicked. */
function anchorOf(root: Element, { kind }: ChartSheetSelection) {
  if (
    kind === "mark" ||
    kind === "series" ||
    kind === "value" ||
    kind === "axis"
  ) {
    const all = [
      ...root.querySelectorAll<HTMLElement>(
        '[data-part="chart-selection-anchor"]',
      ),
    ];
    const pressed = (element: HTMLElement) =>
      Number(element.dataset.pressed ?? 0);
    return all.reduce<HTMLElement | null>(
      (best, item) => (best && pressed(best) >= pressed(item) ? best : item),
      null,
    );
  }
  return root.querySelector<HTMLElement>(
    kind === "panel"
      ? '[data-part="chart-panel"][data-selected]'
      : kind === "part"
        ? '[data-thing="part"][data-selected], [data-part="chart-plot"][data-selected]'
        : `[data-thing="${kind}"][data-selected]`,
  );
}

interface Anchor {
  element: HTMLElement;
  key: string;
  getBoundingClientRect: () => DOMRect;
  contextElement: Element;
}

export function ChartToolbar({
  root,
  ...context
}: ChartToolbarContext & {
  /** The element around the sheet. */
  root: RefObject<HTMLElement | null>;
}) {
  const { selection, chart, narrow } = context;
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  // The drawing loads late, draws itself anew and moves its anchors: it is watched.
  const { kind, id } = selection;
  useLayoutEffect(() => {
    const sheet = root.current;
    if (!sheet) return;
    const find = () => {
      const element = anchorOf(sheet, { kind, id });
      const box = element?.getBoundingClientRect();
      const around = sheet.getBoundingClientRect();
      const key = box
        ? [box.left - around.left, box.top - around.top, box.width, box.height]
            .map(Math.round)
            .join(" ")
        : "";
      setAnchor((now) =>
        now?.element === element && now?.key === key
          ? now
          : element && {
              element,
              key,
              getBoundingClientRect: () => element.getBoundingClientRect(),
              contextElement: element,
            },
      );
    };
    find();
    const changes = new MutationObserver(find);
    changes.observe(sheet, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["style", "data-selected", "data-pressed"],
    });
    const sizes = new ResizeObserver(find);
    sizes.observe(sheet);
    return () => {
      changes.disconnect();
      sizes.disconnect();
    };
  }, [root, kind, id]);
  // The text typed in place has the keyboard: no tools over it.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const sheet = root.current;
    if (!sheet) return;
    const read = () =>
      setTyping(
        sheet.querySelector('[data-part="chart-text-editor"]') !== null,
      );
    read();
    const changes = new MutationObserver(read);
    changes.observe(sheet, { subtree: true, childList: true });
    return () => changes.disconnect();
  }, [root]);
  const groups: ToolGroup<ChartToolbarContext>[] = [
    {
      id: "selected",
      label: "Selected part",
      floating: true,
      tools: chartTools(chart, selection, narrow),
    },
  ];
  return (
    <FloatingToolbar
      groups={groups}
      context={context}
      label="Selected part"
      anchor={anchor}
      open={!typing}
    />
  );
}

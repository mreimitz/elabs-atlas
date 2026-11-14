/**
 * DG-196: the chart editor — the block-editor shell (DG-195) for one `:::chart` block. Five tabs,
 * open in any order: Type (the chart and the recipes), Data (the grid, pasted rows or the CSV),
 * Refine (its shape), Annotate (its words) and Layout (its place on the page), each in its own
 * module under `chart-editor/`. The chart is drawn live on the right on every tab, exactly as
 * the page draws it; a click on a part of it opens the tab and the section that edits it.
 *
 * The editor edits a draft (`chart-editor/model.ts`); nothing is written while it is open until
 * Apply (written, the editor stays open) or Insert chart / Save chart (written, closed). Closing
 * it with changes not yet applied asks first (the shell's dismiss guard).
 */
import type { ChartDatapoint } from "@elabs-ai/components-charts";
import { useEffect, useId, useMemo, useState } from "react";
import { brandBlockModel, type ChartModel } from "../blocks/brand-blocks";
import {
  chartChoice,
  sampleCsv,
  type ChartCategoryId,
  type ChartChoice,
  type ChartRecipe,
} from "../blocks/chart-catalog";
import {
  DEFAULT_CHART_HEAD,
  writeChartCsv,
  type ChartHead,
} from "../blocks/chart-head";
import { parseBlockCsv } from "../../../server/managed/document-references.mjs";
import { BlockEditorShell } from "../block-editor-shell";
import { AnnotateStep } from "./chart-editor/annotate-step";
import { DataStep, type DataMode } from "./chart-editor/data-step";
import { CHART_EDITOR_LABELS as L } from "./chart-editor/labels";
import { LayoutStep } from "./chart-editor/layout-step";
import {
  cloneHead,
  draftOf,
  gridOf,
  sameValue,
  valueOf,
  type ChartEditorDialogProps,
  type ChartPoint,
  type Draft,
  type Theme,
  type Width,
} from "./chart-editor/model";
import {
  ChartPreview,
  PreviewActions,
  type PreviewPart,
} from "./chart-editor/preview";
import { hasDirection, RefineStep } from "./chart-editor/refine-step";
import { TypeStep } from "./chart-editor/type-step";

export { CHART_EDITOR_LABELS } from "./chart-editor/labels";
export {
  CHART_SIZE_LIMITS,
  chartSizeAttributes,
  type ChartEditorDialogProps,
  type ChartEditorValue,
} from "./chart-editor/model";

export type ChartEditorTab = "type" | "data" | "refine" | "annotate" | "layout";

/** The section of each step open when the editor opens. */
function openAtStart(draft: Draft): string[] {
  const choice = chartChoice(draft.choice ?? "");
  const refine = hasDirection(choice, draft)
    ? "direction"
    : draft.type === "scale"
      ? "segment"
      : "series";
  return [refine, "text", "size"];
}

/** The editor, drawn only while open: each opening starts from the block as it is. */
export function ChartEditorDialog(props: ChartEditorDialogProps) {
  return props.open ? <ChartEditor {...props} /> : null;
}

function ChartEditor({
  mode,
  value,
  start,
  onClose,
  onApply,
}: ChartEditorDialogProps) {
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => draftOf(value));
  // What the block holds as the editor writes it: the unsaved-changes baseline.
  const [applied, setApplied] = useState(() => valueOf(draftOf(value), value));
  const [tab, setTab] = useState<ChartEditorTab>(
    start === "caption" ? "annotate" : "type",
  );
  const [sections, setSections] = useState<string[]>(() =>
    openAtStart(draftOf(value)),
  );
  const [focusTarget, setFocusTarget] = useState<string | null>(
    start === "caption" ? `${id}-caption` : null,
  );
  const [seriesKey, setSeriesKey] = useState<string | null>(null);
  const [point, setPoint] = useState<ChartPoint | null>(null);
  const [segment, setSegment] = useState<number | null>(null);
  const [activeNote, setActiveNote] = useState<number | null>(null);
  const [width, setWidth] = useState<Width>("full");
  const [theme, setTheme] = useState<Theme>("light");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<ChartCategoryId | null>(null);
  const [dataMode, setDataMode] = useState<DataMode>("table");
  const [sourceText, setSourceText] = useState<string | null>(null);

  const current = useMemo(() => valueOf(draft, value), [draft, value]);
  const model = useMemo(
    () =>
      brandBlockModel("chart", current.attributes, current.body) as ChartModel,
    [current],
  );
  const choice = chartChoice(draft.choice ?? "");

  const update = (patch: (d: Draft) => Draft) => setDraft((d) => patch(d));
  const setHead = (patch: (h: ChartHead) => void) =>
    update((d) => {
      const head = cloneHead(d.head);
      patch(head);
      return { ...d, head };
    });

  /** Opens `section` on `tab`, focusing the field `focus` once it is drawn. */
  const reveal = (next: ChartEditorTab, section: string, focus?: string) => {
    setTab(next);
    setSections((open) => (open.includes(section) ? open : [...open, section]));
    setFocusTarget(focus ?? null);
  };
  useEffect(() => {
    if (!focusTarget) return;
    // The tab and the section draw first; a few frames at most.
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const target = document.getElementById(focusTarget);
      if (target) {
        target.focus();
        setFocusTarget(null);
      } else if (++tries < 10) frame = requestAnimationFrame(attempt);
      else setFocusTarget(null);
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [focusTarget]);

  const pickChoice = (next: ChartChoice) => {
    setPoint(null);
    setSegment(null);
    update((d) => {
      const head = cloneHead(d.head);
      head.recipe = undefined;
      head.donut = undefined;
      if (next.type !== "scale") {
        head.markers = undefined;
        head.bracket = undefined;
        head.stop = undefined;
        head.break = undefined;
        head.ticks = undefined;
        head.unit = undefined;
      }
      if (next.head) Object.assign(head, cloneHead({ ...head, ...next.head }));
      if (!next.orientation) head.direction.orientation = "vertical";
      if (!next.stacking) head.direction.stacking = "none";
      if (!next.multiples) head.direction.layout = "single";
      const data =
        d.sample && d.type !== next.type ? gridOf(sampleCsv(next)) : null;
      return {
        ...d,
        type: next.type,
        choice: next.id,
        head,
        ...(data ?? {}),
      };
    });
  };

  const applyRecipe = (recipe: ChartRecipe) => {
    const next = chartChoice(recipe.choice);
    if (!next) return;
    const { header, rows } = gridOf(recipe.csv);
    setPoint(null);
    setSegment(null);
    update((d) => ({
      ...d,
      type: next.type,
      choice: next.id,
      title: recipe.title || d.title,
      head: cloneHead({
        ...DEFAULT_CHART_HEAD,
        ...recipe.head,
        recipe: recipe.id,
      } as ChartHead),
      header,
      rows,
      sample: true,
    }));
  };

  const onDatapointClick = (clicked: ChartDatapoint) => {
    if (draft.type === "scale") {
      const index = Number(/^s(\d+)$/.exec(clicked.seriesKey ?? "")?.[1]);
      if (!Number.isInteger(index)) return;
      setSegment(index);
      reveal("refine", "segment");
      return;
    }
    setPoint({
      category: String(
        clicked.category ?? clicked.datum[draft.header[0] ?? ""] ?? "",
      ),
      series: clicked.seriesKey ?? draft.header[1] ?? "",
      value: clicked.value,
    });
    reveal("annotate", "point");
  };
  const selectionStates = useMemo(() => {
    if (draft.type === "scale" && segment !== null) {
      const key = `s${segment}`;
      return (_category: string | number | Date, key2?: string) =>
        key2 === key ? ("selected" as const) : ("associated" as const);
    }
    if (!point) return undefined;
    return (category: string | number | Date, key?: string) =>
      String(category) === point.category &&
      (key === undefined || key === point.series)
        ? ("selected" as const)
        : ("associated" as const);
  }, [draft.type, segment, point]);

  const onPreviewPart = (part: PreviewPart) =>
    reveal("annotate", "text", `${id}-${part}`);

  const addNote = (at: string, series: string) => {
    const index = draft.head.notes.length;
    setHead((h) => {
      h.notes.push({ at: { category: at, series }, text: "Note", arrow: true });
    });
    setActiveNote(index);
    reveal("annotate", "notes", `${id}-note-${index}-text`);
  };

  const onRename = (from: string, to: string) => {
    setHead((h) => {
      for (const s of h.series) if (s.key === from) s.key = to;
      for (const n of h.notes) if (n.at.series === from) n.at.series = to;
      if (h.y2 === from) h.y2 = to;
      if (h.facet?.by === from) h.facet.by = to;
    });
    setSeriesKey((key) => (key === from ? to : key));
    setPoint((p) => (p && p.series === from ? { ...p, series: to } : p));
  };

  const csvText = sourceText ?? writeChartCsv(draft.header, draft.rows);
  // The typed CSV's problems, by kind (the grammar's); the text stays as typed until it reads.
  const sourceProblems = useMemo(() => {
    if (sourceText === null) return [];
    const kinds = new Set(
      parseBlockCsv(sourceText).problems.map((p) => p.kind),
    );
    return [...kinds].map(
      (kind) => L.csvProblems[kind as keyof typeof L.csvProblems] ?? kind,
    );
  }, [sourceText]);
  const onCsvText = (text: string) => {
    setSourceText(text);
    // Text that reads reaches the chart as it is typed.
    if (parseBlockCsv(text).problems.length) return;
    const { header, rows } = gridOf(text);
    update((d) => ({ ...d, header, rows, sample: false }));
  };
  const onCsvDone = () => {
    if (sourceText !== null && !parseBlockCsv(sourceText).problems.length)
      setSourceText(null);
  };

  const dirty = !sameValue(current, applied) || sourceProblems.length > 0;
  const cannotApply = !draft.type || sourceProblems.length > 0;
  const step = { id, draft, model, update, setHead };

  const tabs = [
    {
      id: "type",
      label: L.tabs.type,
      content: (
        <TypeStep
          id={id}
          draft={draft}
          search={search}
          onSearch={setSearch}
          category={category}
          onCategory={setCategory}
          onPick={pickChoice}
          onRecipe={applyRecipe}
        />
      ),
    },
    {
      id: "data",
      label: L.tabs.data,
      content: (
        <DataStep
          {...step}
          choice={choice}
          mode={dataMode}
          onMode={(next) => {
            onCsvDone();
            setDataMode(next);
          }}
          csvText={csvText}
          onCsvText={onCsvText}
          onCsvDone={onCsvDone}
          csvProblems={sourceProblems}
          onRename={onRename}
        />
      ),
    },
    {
      id: "refine",
      label: L.tabs.refine,
      content: (
        <RefineStep
          {...step}
          choice={choice}
          open={sections}
          onOpen={setSections}
          seriesKey={seriesKey}
          onSeriesKey={setSeriesKey}
          segment={segment}
          onSegment={setSegment}
          onAddMarker={(at) => {
            const index = draft.head.markers?.length ?? 0;
            setHead((h) => {
              h.markers = [...(h.markers ?? []), { at }];
            });
            reveal("annotate", "markers", `${id}-marker-${index}-at`);
          }}
        />
      ),
    },
    {
      id: "annotate",
      label: L.tabs.annotate,
      content: (
        <AnnotateStep
          {...step}
          open={sections}
          onOpen={setSections}
          point={point}
          activeNote={activeNote}
          onAddNote={addNote}
          onRemoveNote={(i) => {
            setHead((h) => void h.notes.splice(i, 1));
            setActiveNote(null);
          }}
          onSeries={(key) => {
            setSeriesKey(key);
            reveal("refine", "series");
          }}
        />
      ),
    },
    {
      id: "layout",
      label: L.tabs.layout,
      content: <LayoutStep {...step} open={sections} onOpen={setSections} />,
    },
  ];

  return (
    <BlockEditorShell
      slot="atlas-chart-editor"
      title={L.title}
      description={L.description}
      tabs={tabs}
      tab={tab}
      onTabChange={(next) => {
        if (tab === "data") onCsvDone();
        setTab(next as ChartEditorTab);
      }}
      tabListLabel={L.tabList}
      previewSide="end"
      fill
      previewActions={
        <PreviewActions
          width={width}
          onWidth={setWidth}
          theme={theme}
          onTheme={setTheme}
        />
      }
      preview={
        <ChartPreview
          draft={draft}
          model={model}
          width={width}
          theme={theme}
          textSelected={tab === "annotate" && sections.includes("text")}
          onPart={onPreviewPart}
          onDatapointClick={onDatapointClick}
          selectionStates={selectionStates}
        />
      }
      dirty={dirty}
      onClose={onClose}
      onApplyAndKeep={() => {
        onApply(current, true);
        setApplied(current);
      }}
      applyAndKeepLabel={L.apply}
      applyAndKeepDisabled={cannotApply}
      onApply={() => onApply(current)}
      applyLabel={mode === "insert" ? L.insert : L.save}
      applyDisabled={cannotApply}
      data-mode={mode}
    />
  );
}

/**
 * DG-555: the chart editor. One chart, as text in and text out: `source` is the chart format's
 * text, every edit serializes the edited chart and reports the new text through `onChange`.
 *
 * The bar is the shared `AssetBar`: the place and the save state, the views (Chart, Data,
 * Source), undo and redo, Done (the screen's one accent control) and More. The Chart view shows
 * the sheet on the workspace, with the walkthrough under it and the inspector beside it; things
 * are selected, edited in place and dragged on the sheet itself. The Data view is the typed
 * grid beside a small live sheet. The Source view is the text; while the text is not a valid
 * chart the other views keep the last valid chart, say where the problem is and change nothing.
 *
 * The edits and the history are React-free (`chart-edit.mjs`, `chart-history.mjs`); this file
 * holds the state and the keyboard. An edit keeps the text it changes: only what it changed is
 * written into the text, comments and all (`chart-text.mjs`).
 *
 * Hosted (`host`, the chart page in Edit): the editor draws no bar. The page's one bar draws its
 * views, Undo and Redo (`chart-bar-controls.tsx`, through `chart-editor-bar.ts`), its save state
 * and Done; the page saves every text the editor reports as a new revision.
 *
 * The checks (DG-561) run on the chart as it is edited. Their entry is in the bar; their list
 * takes the inspector's place until a result is chosen, something is selected or Escape
 * (`chart-editor-checks.tsx`).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  EllipsisVertical,
  Eye,
  Monitor,
  Moon,
  Redo2,
  Smartphone,
  Sun,
  Undo2,
  Columns2,
} from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  ToggleGroup,
  ToggleGroupItem,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import { InspectorPanel } from "../compat/flow";
import { PanelTitle } from "../panes/panel-title";
import { AssetBar } from "../shell/asset-bar";
import { useLayer } from "../shell/layer-stack";
import { WithTooltip } from "../shell/with-tooltip";
import {
  loadChart,
  serializeChart,
  type Chart,
  type ChartDiagnostic,
} from "../spec/chart-source.mjs";
import { isCardChart } from "../spec/chart-card-source.mjs";
import { chartSeries } from "../spec/chart-values.mjs";
import { schemeAttributes, type ColourScheme } from "../themes/app-theme";
import { designAxes } from "./chart-design-options.mjs";
import * as edits from "./chart-edit.mjs";
import { ChartToolbar } from "./chart-editor-toolbar";
import { markKeyPatch } from "./chart-mark-keys.mjs";
import { ChartPeriodBar } from "./chart-period-bar";
import type { PlotEditing } from "./chart-plot-overlay";
import { ChartChecksButton } from "./chart-checks-button";
import type { ChartCheckResult, ChartCheckRoute } from "./chart-checks.mjs";
import {
  ChartChecksList,
  focusChecksEntry,
  goToFix,
  settingName,
  useChartChecks,
} from "./chart-editor-checks";
import { ChartArrange } from "./chart-editor-arrange";
import { ChartDataView } from "./chart-editor-data";
import { RevealContext } from "./chart-editor-fields";
import {
  ChartInspector,
  inspectorTitle,
  type ApplyEdit,
} from "./chart-editor-inspector";
import { ChartSourceView } from "./chart-editor-source";
import { ChartStepLine } from "./chart-editor-steps";
import { ChartWalkthroughBar } from "./chart-walkthrough";
import { rowsNote, textErrors } from "./chart-unloaded";
import {
  CHART_VIEWS,
  chartEditorBarActions,
  useChartEditorBar,
  type ChartEditorView,
} from "./chart-editor-bar";
import { editChartText } from "./chart-text.mjs";
import {
  VISION_CHECKS,
  VISION_LABELS,
  visionFilter,
  visionFilterId,
  visionMatrix,
  type VisionCheck,
} from "./chart-vision";
import {
  canRedo,
  canUndo,
  createHistory,
  recordChart,
  redoChart,
  sealHistory,
  undoChart,
  type ChartHistory,
} from "./chart-history.mjs";
import {
  ChartSheet,
  type ChartSheetSelection,
  type SheetWidth,
} from "./chart-sheet";
import { readValueSelection } from "./chart-sheet-shared";
import { SHEET_MIN_WIDTHS, sizeAdjusted } from "./chart-sizes.mjs";

export type { ChartEditorView };
export type ChartSaveState = "saved" | "saving" | "unsaved" | "failed";

/** One step of the breadcrumb; the last is the chart itself. */
export interface ChartEditorPlace {
  label: string;
  /** Absent: the item is text, not a way back. */
  onOpen?: () => void;
}

interface ChartEditorText {
  /** The chart's text. A text given from outside that the editor did not write resets it. */
  source: string;
  /** The chart's new text, after every edit that leaves a valid chart. */
  onChange: (text: string) => void;
  /**
   * DG-593: the Data view of a chart that reads a table, whose rows the caller loads; `draft` is
   * the text as written. Absent, the view says the rows are not loaded.
   */
  tableData?: (draft: string) => ReactNode;
}

/** The editor on its own, with its own bar. */
interface StandaloneChartEditor extends ChartEditorText {
  host?: undefined;
  onDone: () => void;
  place: readonly ChartEditorPlace[];
  saveState: ChartSaveState;
}

/** The editor on the hosted chart page: the page's bar holds its controls. */
interface HostedChartEditor extends ChartEditorText {
  /** The chart's managed path, the bar's key. */
  host: string;
}

export type ChartEditorProps = StandaloneChartEditor | HostedChartEditor;

const SAVE_LABELS: Record<ChartSaveState, string> = {
  saved: "Saved",
  saving: "Saving…",
  unsaved: "Not saved yet",
  failed: "Not saved",
};
const WIDTHS: readonly (readonly [SheetWidth, string, ReactNode])[] = [
  ["full", "Preview: full width", <Monitor key="full" aria-hidden="true" />],
  [
    "column",
    "Preview: text column",
    <Columns2 key="column" aria-hidden="true" />,
  ],
  ["phone", "Preview: phone", <Smartphone key="phone" aria-hidden="true" />],
];

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iP(hone|ad|od)/.test(navigator.platform);
const MOD = IS_MAC ? "⌘" : "Ctrl+";

interface EditorState {
  /** The charts; null while the source never was a valid chart. */
  history: ChartHistory | null;
  /** The text shown in the Source view. */
  text: string;
  /** The problems of `text`; empty when `text` is the present chart. */
  diagnostics: ChartDiagnostic[];
}

/**
 * The text a chart was read from. A chart typed in the Source view keeps its text as typed
 * (its comments and its layout) through undo and redo; an edited chart has none and is written
 * out by `serializeChart`.
 */
const typedText = new WeakMap<Chart, string>();
const textOf = (chart: Chart) => typedText.get(chart) ?? serializeChart(chart);

function stateFrom(source: string): EditorState {
  const loaded = loadChart(source);
  if (loaded.chart) typedText.set(loaded.chart, source);
  return {
    history: loaded.chart ? createHistory(loaded.chart) : null,
    text: source,
    diagnostics: loaded.chart ? [] : loaded.diagnostics,
  };
}

const SOURCE_FIRST: ChartDiagnostic = {
  code: "not-a-chart",
  severity: "error",
  path: "",
  message: "Fix the source first; the chart shown is the last valid one.",
};

/** A key event's target is a field that takes the key itself. */
const inField = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
const inside = (target: EventTarget | null, selector: string) =>
  target instanceof Element && target.closest(selector) !== null;

export function ChartEditor(props: ChartEditorProps) {
  const { source, onChange, host } = props;
  const [state, setState] = useState(() => stateFrom(source));
  // Edits read the newest state at once (a drag makes several between two renders).
  const stateRef = useRef(state);
  const emitted = useRef(source);
  const [ownView, setOwnView] = useState<ChartEditorView>("chart");
  const hostView = useChartEditorBar((s) =>
    host !== undefined && s.path === host ? s.view : null,
  );
  const view = host === undefined ? ownView : (hostView ?? "chart");
  const [selection, setSelection] = useState<ChartSheetSelection | null>(null);
  const [stepId, setStepId] = useState<string | null>(null);
  // DG-558: the walkthrough plays as a reader gets it, in place of the editing controls.
  const [play, setPlay] = useState(false);
  // DG-561: the list of checks is open, and the last result followed to its fix.
  const [checksOpen, setChecksOpen] = useState(false);
  const [fix, setFix] = useState<{ at: number; route: ChartCheckRoute } | null>(
    null,
  );
  const editorRef = useRef<HTMLDivElement | null>(null);
  const paletteRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<SheetWidth>("full");
  const [otherScheme, setOtherScheme] = useState(false);
  const [vision, setVision] = useState<VisionCheck>("off");
  // The room the sheet has: a preview wider than it falls back to the widest that fits.
  const [room, setRoom] = useState<number | null>(null);
  // DG-556: the setting a tool on the chart asked for.
  const [field, setField] = useState<{ at: number; setting: string } | null>(
    null,
  );
  const roomRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = roomRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setRoom(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  });
  const fits = (wanted: SheetWidth): SheetWidth =>
    room === null || wanted === "phone" || room >= SHEET_MIN_WIDTHS[wanted]
      ? wanted
      : fits(wanted === "full" ? "column" : "phone");

  // DG-562: the chart drawn while a divider or the edge of a row is dragged on it.
  const [draft, setDraft] = useState<Chart | null>(null);

  const commit = (next: EditorState, emit: boolean) => {
    stateRef.current = next;
    setState(next);
    if (emit && next.text !== emitted.current) {
      emitted.current = next.text;
      onChange(next.text);
    }
  };

  // A text from outside that this editor did not write: start again from it.
  useEffect(() => {
    if (source === emitted.current) return;
    emitted.current = source;
    const next = stateFrom(source);
    stateRef.current = next;
    setState(next);
    setSelection(null);
    setStepId(null);
  }, [source]);

  const broken = state.diagnostics.length > 0;
  // DG-593: only the table's rows are missing, so no earlier chart stands in for this text.
  const waiting =
    textErrors(state.diagnostics).length === 0
      ? rowsNote(state.diagnostics)
      : null;
  const chart = waiting ? null : (state.history?.present ?? null);
  // DG-562: the parts are arranged on the chart, where it is drawn as laid out for a wide page.
  const drawnWidth = fits(width);
  const drawn = chart !== null && !isCardChart(chart);
  const arranging = drawn && !broken && drawnWidth === "full";
  // A narrow preview arranges that size only. A window too small for the full width, with the
  // full preview chosen, keeps the settings of the wide page.
  const size =
    drawn && width !== "full" && drawnWidth !== "full" ? drawnWidth : null;

  const apply: ApplyEdit = (edit, key) => {
    const now = stateRef.current;
    if (!now.history) return [SOURCE_FIRST];
    if (now.diagnostics.length > 0) return [SOURCE_FIRST];
    const result = edit(now.history.present);
    if (!result.chart) return result.diagnostics;
    // Only what the edit changed is written into the text; undo and redo give it back as is.
    const text = editChartText(now.text, now.history.present, result.chart);
    typedText.set(result.chart, text);
    commit(
      {
        history: recordChart(now.history, result.chart, { key: key ?? null }),
        text,
        diagnostics: [],
      },
      true,
    );
    return null;
  };
  const travel = (move: (history: ChartHistory) => ChartHistory) => {
    const now = stateRef.current;
    if (!now.history) return;
    const history = move(now.history);
    commit({ history, text: textOf(history.present), diagnostics: [] }, true);
  };
  // Undo of a source that is not a chart gives the last valid chart's text back.
  const undo = () =>
    travel(stateRef.current.diagnostics.length > 0 ? sealHistory : undoChart);
  const redo = () => {
    if (stateRef.current.diagnostics.length === 0) travel(redoChart);
  };
  const setSourceText = (text: string) => {
    const now = stateRef.current;
    if (text === now.text) return;
    const loaded = loadChart(text);
    if (!loaded.chart) {
      // Reported too: the page holds the typed text as unsaved and asks before it is dropped.
      commit({ ...now, text, diagnostics: loaded.diagnostics }, true);
      return;
    }
    typedText.set(loaded.chart, text);
    commit(
      {
        history: now.history
          ? recordChart(now.history, loaded.chart, { key: "source" })
          : createHistory(loaded.chart),
        text,
        diagnostics: [],
      },
      true,
    );
  };
  const seal = () => {
    const now = stateRef.current;
    if (now.history)
      commit({ ...now, history: sealHistory(now.history) }, false);
  };
  const leaveView = () => {
    seal();
    setChecksOpen(false);
  };
  const setView = (next: ChartEditorView) => {
    leaveView();
    if (host === undefined) setOwnView(next);
    else chartEditorBarActions.setView(next);
  };
  const undoable = Boolean(state.history && (broken || canUndo(state.history)));
  const redoable = Boolean(state.history && !broken && canRedo(state.history));

  const appScheme: ColourScheme =
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-color-scheme") === "dark"
      ? "dark"
      : "light";
  const previewScheme: ColourScheme = otherScheme
    ? appScheme === "dark"
      ? "light"
      : "dark"
    : appScheme;

  // DG-561: what the checks find in the chart as it is now, in the previewed scheme.
  const report = useChartChecks(chart, previewScheme, paletteRef);
  const checks = broken || !report ? null : report.results.length;
  const checksShown = checksOpen && view === "chart" && checks !== null;
  const toggleChecks = () => {
    if (checksShown) {
      setChecksOpen(false);
      return;
    }
    if (view !== "chart") setView("chart");
    else seal();
    setSelection(null);
    setChecksOpen(true);
  };
  const followCheck = ({ route }: ChartCheckResult) => {
    if (route.view !== view) setView(route.view);
    setChecksOpen(false);
    setStepId(null);
    setSelection("select" in route ? route.select : null);
    setFix((last) => ({ at: (last?.at ?? 0) + 1, route }));
  };
  // DG-566: "Rename" writes the regions a check suggested; the list stays open, with the focus.
  const fixCheck = (result: ChartCheckResult) => {
    const fixes = result.detail.fixes ?? [];
    if (fixes.length === 0) return;
    apply((now) => edits.renameMapRows(now, fixes));
    editorRef.current
      ?.querySelector<HTMLElement>('[data-part="chart-checks"]')
      ?.focus();
  };
  const closeChecks = () => {
    setChecksOpen(false);
    focusChecksEntry();
  };
  // The fix is on the page once the view and the selection of its route are drawn.
  useEffect(() => {
    const now = stateRef.current.history?.present;
    if (fix && now && editorRef.current)
      goToFix(editorRef.current, now, fix.route);
  }, [fix]);

  useEffect(() => {
    const control = field
      ? [
          ...(editorRef.current?.querySelectorAll(
            '[data-part="chart-inspector"] [data-setting]',
          ) ?? []),
        ]
          .find((item) => item.getAttribute("data-setting") === field.setting)
          ?.querySelector<HTMLElement>(
            "input, textarea, [contenteditable='true'], button",
          )
      : null;
    control?.focus();
    if (
      control instanceof HTMLInputElement ||
      control instanceof HTMLTextAreaElement
    )
      control.select();
  }, [field]);

  // Hosted: the page's bar draws the views, Undo, Redo and the checks; they reach this editor here.
  const barSteps = { undo, redo, leaveView, toggleChecks };
  const barStepsRef = useRef(barSteps);
  barStepsRef.current = barSteps;
  useEffect(() => {
    if (host === undefined) return;
    chartEditorBarActions.attach(host, {
      undo: () => barStepsRef.current.undo(),
      redo: () => barStepsRef.current.redo(),
      leaveView: () => barStepsRef.current.leaveView(),
      toggleChecks: () => barStepsRef.current.toggleChecks(),
    });
    return () => chartEditorBarActions.detach(host);
  }, [host]);
  useEffect(() => {
    if (host !== undefined)
      chartEditorBarActions.report(host, {
        canUndo: undoable,
        canRedo: redoable,
      });
  }, [host, undoable, redoable]);
  useEffect(() => {
    if (host !== undefined)
      chartEditorBarActions.reportChecks(host, {
        checks,
        checksOpen: checksShown,
      });
  }, [host, checks, checksShown]);

  // A selection or a step the chart no longer has (undo, an edit of the source) is dropped.
  const liveSelection =
    chart && selection && selectionExists(chart, selection) ? selection : null;
  const liveStep =
    chart && stepId && chart.steps.some((step) => step.id === stepId)
      ? stepId
      : null;
  // Anything that edits or looks elsewhere (a check followed, the data, a broken source) ends it.
  const playing =
    play &&
    !broken &&
    !checksShown &&
    view === "chart" &&
    liveStep !== null &&
    liveSelection === null;
  useEffect(() => {
    if (play && !playing) setPlay(false);
  }, [play, playing]);
  const startPlay = () => {
    select(null);
    setStepId(liveStep ?? chart?.steps[0]?.id ?? null);
    setPlay(true);
  };
  /** Back to editing, at the step shown last, with the focus on Play again. */
  const endPlay = () => {
    setPlay(false);
    requestAnimationFrame(() =>
      editorRef.current
        ?.querySelector<HTMLElement>('[data-walkthrough="start"]')
        ?.focus(),
    );
  };
  const select = (next: ChartSheetSelection | null) => {
    seal();
    setChecksOpen(false);
    setSelection(next);
  };

  // The shell hears Escape first and would end editing: a selection is a layer above it, so the
  // first Escape only clears the selection (DG-562). In a field the handler below does it.
  useLayer(liveSelection !== null && view === "chart", "chart-selection", () =>
    select(null),
  );
  // The list of checks is one too. Opening it clears the selection, so only one is ever open.
  useLayer(checksShown, "chart-checks", closeChecks);

  // A playing walkthrough ends before editing does, wherever the focus is.
  useLayer(playing, "chart-walkthrough", endPlay);

  // The keyboard of the editor. On the window: a drag or a click on the drawing leaves the
  // focus on the page. The newest handlers are read through a ref.
  const keys = useRef({
    undo,
    redo,
    apply,
    select,
    liveSelection,
    chart,
    size,
    view,
    closeChecks: checksShown ? closeChecks : null,
  });
  keys.current = {
    undo,
    redo,
    apply,
    select,
    liveSelection,
    chart,
    size,
    view,
    closeChecks: checksShown ? closeChecks : null,
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const now = keys.current;
      const target = event.target;
      // Monaco and the text edited in place keep their own undo and their own keys.
      if (
        inside(target, ".monaco-editor") ||
        inside(target, '[data-part="chart-text-editor"]') ||
        inside(target, '[role="menu"], [role="listbox"], [role="dialog"]')
      )
        return;
      const mod = IS_MAC ? event.metaKey : event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) now.redo();
        else now.undo();
        return;
      }
      if (mod && key === "y" && !IS_MAC) {
        event.preventDefault();
        now.redo();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape" && now.closeChecks) {
        now.closeChecks();
        return;
      }
      const selected = now.liveSelection;
      if (!selected || !now.chart || now.view !== "chart") return;
      if (event.key === "Escape") {
        now.select(null);
        return;
      }
      if (inField(target)) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        const id = selected.id;
        if (!id) return;
        const part = now.chart.parts.find((item) => item.id === id);
        // At a narrow size a part is hidden, never removed from the wide page too.
        if (selected.kind === "part" && (part?.kind === "chart" || now.size))
          return;
        const refused =
          selected.kind === "mark"
            ? now.apply((from) => edits.removeMark(from, id))
            : selected.kind === "part"
              ? now.apply((from) => edits.removePart(from, id))
              : [SOURCE_FIRST];
        if (!refused) {
          event.preventDefault();
          now.select(null);
        }
        return;
      }
      if (
        event.key.startsWith("Arrow") &&
        selected.kind === "mark" &&
        (target === document.body || inside(target, "[data-chart-stage]")) &&
        !inside(target, '[role="toolbar"], [role="slider"]')
      ) {
        const id = selected.id;
        const mark = now.chart.marks.find((item) => item.id === id);
        const patch =
          mark && markKeyPatch(now.chart, mark, event.key, event.shiftKey);
        if (!id || !patch) return;
        event.preventDefault();
        now.apply((from) => edits.setMark(from, id, patch), `mark.${id}.move`);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // DG-556: a tool on the chart that needs typing goes to the field in the inspector, once the
  // inspector shows the selected thing.
  const focusSetting = (setting: string) => {
    setField((last) => ({ at: (last?.at ?? 0) + 1, setting }));
  };
  const editMarkText = (id: string) =>
    focusSetting(
      stateRef.current.history?.present.marks.find((mark) => mark.id === id)
        ?.kind === "note"
        ? "Text"
        : "Label",
    );
  const addMark: NonNullable<PlotEditing["onAddMark"]> = (kind, fields) => {
    seal();
    let added: string | undefined;
    const refused = apply((now) => {
      const result = edits.showMark(now, liveStep, kind, fields);
      added = result.chart?.marks.at(-1)?.id;
      return result;
    });
    if (refused || !added) return;
    select({ kind: "mark", id: added });
    editMarkText(added);
  };

  const sheet = (preview: SheetWidth, editable: boolean) =>
    chart ? (
      <div
        {...(otherScheme ? schemeAttributes(previewScheme) : {})}
        data-chart-sheet-frame=""
        data-preview-scheme={previewScheme}
        data-preview-vision={vision}
        className="grid justify-items-center"
        style={{ filter: visionFilter(vision) }}
      >
        <ChartSheet
          chart={editable && arranging && draft ? draft : chart}
          stepId={editable || playing ? liveStep : null}
          width={preview}
          className="w-full"
          selected={editable ? liveSelection : null}
          onSelect={editable && !broken ? select : undefined}
          onEditText={
            editable && !broken
              ? (thing, text) =>
                  apply((now) =>
                    thing.kind === "part"
                      ? edits.setPart(now, thing.id ?? "", { text })
                      : thing.kind === "headline" ||
                          thing.kind === "subheader" ||
                          thing.kind === "source" ||
                          thing.kind === "note" ||
                          thing.kind === "byline"
                        ? edits.setTextSlot(now, thing.kind, text)
                        : { chart: now, diagnostics: [] },
                  )
              : undefined
          }
          onMarkValue={
            editable && !broken
              ? (id, value) =>
                  apply(
                    (now) => edits.setMark(now, id, { value }),
                    `mark.${id}.value`,
                  )
              : undefined
          }
          onMarkDragEnd={editable && !broken ? seal : undefined}
          onMarkPatch={
            editable && !broken
              ? (id, patch) =>
                  apply(
                    (now) => edits.setMark(now, id, patch),
                    `mark.${id}.move`,
                  )
              : undefined
          }
          onAddMark={editable && !broken ? addMark : undefined}
          onEditMark={
            editable && !broken
              ? (id) => {
                  select({ kind: "mark", id });
                  editMarkText(id);
                }
              : undefined
          }
          onTreeOpen={
            editable && !broken && liveStep
              ? (names) =>
                  apply(
                    (now) => edits.showOpen(now, liveStep, names),
                    `step.${liveStep}.open`,
                  )
              : undefined
          }
          arrange={
            editable && arranging ? (
              <ChartArrange
                chart={chart}
                draft={draft}
                onDraft={setDraft}
                apply={apply}
                seal={seal}
                onSelect={select}
              />
            ) : undefined
          }
        />
      </div>
    ) : null;

  const firstProblem = textErrors(state.diagnostics)[0];
  const notice = waiting ? (
    <Alert data-part="chart-rows-not-loaded">
      <AlertDescription>
        {waiting}
        {view === "data" ? " The numbers are in the table." : ""}
      </AlertDescription>
    </Alert>
  ) : broken ? (
    <Alert variant="destructive" data-part="chart-source-notice">
      <AlertTitle>
        {chart
          ? "The source has a problem; this is the last valid chart"
          : "The source is not a chart yet"}
      </AlertTitle>
      <AlertDescription>
        {firstProblem?.line ? `Line ${firstProblem.line}: ` : ""}
        {firstProblem?.message} Nothing can be changed here until the Source
        view is fixed.
      </AlertDescription>
    </Alert>
  ) : null;

  return (
    <TooltipProvider>
      <div
        ref={editorRef}
        data-part="chart-editor"
        data-view={view}
        data-hosted={host === undefined ? undefined : ""}
        className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-background text-foreground"
      >
        {/* The theme's colours in the previewed scheme, for the checks in every view. */}
        <div
          ref={paletteRef}
          hidden
          data-part="chart-palette"
          {...(otherScheme ? schemeAttributes(previewScheme) : {})}
        />
        {/* Hosted, the page's one bar holds all of this (DG-454: never a second bar). */}
        {props.host === undefined ? (
          <AssetBar
            loading={false}
            // A phone's bar is two rows: the place and the actions, then the views.
            className="flex h-auto min-h-header flex-wrap justify-between gap-y-1 px-2 py-1 sm:grid sm:h-header sm:grid-cols-[minmax(0,1fr)_max-content_minmax(0,1fr)] sm:px-4 sm:py-0"
            locationClassName="flex-1 sm:flex-none"
            viewsClassName="order-last w-full sm:order-none sm:w-auto"
            location={
              <Breadcrumb className="min-w-0">
                <BreadcrumbList className="flex-nowrap">
                  {props.place.map((item, at) => (
                    // The trail is short and fixed; a label can repeat, its place cannot.
                    <span key={at} className="contents">
                      {at > 0 ? <BreadcrumbSeparator /> : null}
                      <BreadcrumbItem className="min-w-0">
                        {at === props.place.length - 1 || !item.onOpen ? (
                          <BreadcrumbPage className="truncate">
                            {item.label}
                          </BreadcrumbPage>
                        ) : (
                          <BreadcrumbLink asChild>
                            <button type="button" onClick={item.onOpen}>
                              {item.label}
                            </button>
                          </BreadcrumbLink>
                        )}
                      </BreadcrumbItem>
                    </span>
                  ))}
                </BreadcrumbList>
              </Breadcrumb>
            }
            state={
              <span
                role="status"
                data-part="chart-save-state"
                data-state={props.saveState}
                className="shrink-0 text-xs text-muted-foreground"
              >
                {SAVE_LABELS[props.saveState]}
              </span>
            }
            views={
              <ToggleGroup
                type="single"
                variant="segmented"
                size="sm"
                value={view}
                aria-label="View"
              >
                {CHART_VIEWS.map(([id, label]) => (
                  <ToggleGroupItem
                    key={id}
                    value={id}
                    data-view-switch={id}
                    onClick={() => setView(id)}
                  >
                    {label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            }
            actions={
              <>
                <WithTooltip label="Undo" shortcut={`${MOD}Z`}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-action="undo"
                    disabled={!undoable}
                    onClick={undo}
                  >
                    <Undo2 aria-hidden="true" />
                  </Button>
                </WithTooltip>
                <WithTooltip
                  label="Redo"
                  shortcut={IS_MAC ? "⇧⌘Z" : "Ctrl+Shift+Z"}
                >
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-action="redo"
                    disabled={!redoable}
                    onClick={redo}
                  >
                    <Redo2 aria-hidden="true" />
                  </Button>
                </WithTooltip>
                <ChartChecksButton
                  count={checks}
                  open={checksShown}
                  onToggle={toggleChecks}
                />
                <Button size="sm" data-action="done" onClick={props.onDone}>
                  Done
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="More"
                      data-action="more"
                    >
                      <EllipsisVertical aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      data-action="copy-source"
                      onSelect={() =>
                        void navigator.clipboard?.writeText(state.text)
                      }
                    >
                      Copy the chart as text
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            }
          />
        ) : null}

        {view === "chart" ? (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            <main
              data-chart-stage=""
              className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto bg-muted p-3 sm:p-6"
              onClick={(event) => {
                // A click on the workspace itself, beside the sheet, selects nothing.
                if (event.target === event.currentTarget) select(null);
              }}
            >
              {notice}
              {chart ? (
                <div
                  className="mx-auto flex w-full flex-col gap-2"
                  style={{ maxWidth: 1120 }}
                >
                  <div className="flex items-center justify-end gap-1">
                    <ToggleGroup
                      type="single"
                      variant="segmented"
                      size="sm"
                      value={width}
                      aria-label="Preview width"
                    >
                      {WIDTHS.map(([id, label, icon]) => {
                        const adjusted =
                          !isCardChart(chart) && sizeAdjusted(chart, id);
                        return (
                          <WithTooltip
                            key={id}
                            label={adjusted ? `${label}, adjusted` : label}
                            side="top"
                          >
                            <ToggleGroupItem
                              value={id}
                              data-preview-width={id}
                              data-adjusted={adjusted ? "" : undefined}
                              className="relative"
                              onClick={() => setWidth(id)}
                            >
                              {icon}
                              {adjusted ? (
                                <span
                                  aria-hidden="true"
                                  className="absolute end-1 top-1 size-1.5 rounded-full bg-current"
                                />
                              ) : null}
                            </ToggleGroupItem>
                          </WithTooltip>
                        );
                      })}
                    </ToggleGroup>
                    <WithTooltip
                      label={
                        previewScheme === "dark"
                          ? "Preview: dark"
                          : "Preview: light"
                      }
                      side="top"
                    >
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-pressed={otherScheme}
                        data-preview-scheme-switch=""
                        onClick={() => setOtherScheme((on) => !on)}
                      >
                        {previewScheme === "dark" ? (
                          <Moon aria-hidden="true" />
                        ) : (
                          <Sun aria-hidden="true" />
                        )}
                      </Button>
                    </WithTooltip>
                    <VisionMenu check={vision} onCheck={setVision} />
                  </div>
                  <div className="flex justify-center">
                    <div
                      ref={roomRef}
                      className="w-full min-w-0"
                      data-sheet-width={drawnWidth}
                    >
                      {sheet(drawnWidth, !playing)}
                    </div>
                  </div>
                  {!playing && !broken && liveSelection ? (
                    <ChartToolbar
                      root={roomRef}
                      chart={chart}
                      selection={liveSelection}
                      stepId={liveStep}
                      apply={apply}
                      onSelect={select}
                      onAddMark={(kind, fields = {}) => addMark(kind, fields)}
                      onField={focusSetting}
                      onType={() =>
                        roomRef.current
                          ?.querySelector("[data-thing][data-selected]")
                          ?.dispatchEvent(
                            new MouseEvent("dblclick", { bubbles: true }),
                          )
                      }
                      narrow={size !== null}
                    />
                  ) : null}
                  {!playing && !broken ? (
                    <ChartPeriodBar
                      chart={chart}
                      stepId={liveStep}
                      apply={apply}
                      seal={seal}
                    />
                  ) : null}
                  {playing ? (
                    <ChartWalkthroughBar
                      steps={chart.steps}
                      index={chart.steps.findIndex(
                        (step) => step.id === liveStep,
                      )}
                      className="sticky bottom-0 z-10"
                      onIndex={(to) => {
                        if (to === null) endPlay();
                        else setStepId(chart.steps[to]?.id ?? null);
                      }}
                    />
                  ) : !broken ? (
                    <ChartStepLine
                      chart={chart}
                      stepId={liveStep}
                      onStep={(id) => {
                        select(null);
                        setStepId(id);
                      }}
                      apply={apply}
                      onPlay={startPlay}
                    />
                  ) : null}
                </div>
              ) : null}
            </main>
            {chart && !broken && !playing ? (
              <div
                data-part="chart-inspector-place"
                className="h-[45%] min-h-0 w-full shrink-0 border-t md:h-auto md:w-[320px] md:border-t-0"
              >
                <InspectorPanel
                  open
                  hasSelection
                  selectionKey={
                    checksShown
                      ? "checks"
                      : // A followed check opens the inspector anew: no search left in it.
                        `${fix?.at ?? 0}:${liveSelection?.kind ?? "chart"}:${liveSelection?.id ?? liveStep ?? ""}`
                  }
                  title={
                    <PanelTitle
                      title={
                        checksShown
                          ? "Checks"
                          : inspectorTitle(chart, liveSelection, liveStep)
                      }
                    />
                  }
                  width="100%"
                  className="h-full"
                >
                  {checksShown && report ? (
                    <ChartChecksList
                      report={report}
                      onFollow={followCheck}
                      onFix={fixCheck}
                    />
                  ) : (
                    <RevealContext.Provider
                      value={fix ? settingName(fix.route) : null}
                    >
                      <ChartInspector
                        chart={chart}
                        selection={liveSelection}
                        stepId={liveStep}
                        apply={apply}
                        onSelect={select}
                        arranging={arranging}
                        size={size}
                      />
                    </RevealContext.Provider>
                  )}
                </InspectorPanel>
              </div>
            ) : null}
          </div>
        ) : null}

        {view === "data" ? (
          <div className="flex min-h-0 flex-1 flex-col-reverse gap-4 overflow-auto bg-muted p-3 sm:p-6 lg:flex-row">
            <div className="min-w-0 flex-1">
              {waiting && props.tableData ? (
                props.tableData(state.text)
              ) : (
                <>
                  {notice}
                  {chart && !broken ? (
                    <ChartDataView chart={chart} apply={apply} />
                  ) : null}
                </>
              )}
            </div>
            {chart ? (
              <aside
                aria-label="Live preview"
                data-part="chart-data-preview"
                className="w-full shrink-0 lg:sticky lg:top-0 lg:w-[380px] lg:self-start"
              >
                {sheet("phone", false)}
              </aside>
            ) : null}
          </div>
        ) : null}

        {view === "source" ? (
          <div className="flex min-h-0 flex-1 flex-col bg-muted p-3 sm:p-6">
            <ChartSourceView
              text={state.text}
              diagnostics={state.diagnostics}
              onText={setSourceText}
            />
          </div>
        ) : null}
      </div>
    </TooltipProvider>
  );
}

function selectionExists(chart: Chart, selection: ChartSheetSelection) {
  if (selection.kind === "mark")
    return chart.marks.some((mark) => mark.id === selection.id);
  if (selection.kind === "part")
    return chart.parts.some((part) => part.id === selection.id);
  if (selection.kind === "panel") return chart.panels !== null;
  if (selection.kind === "series") {
    if (isCardChart(chart)) return false;
    try {
      return chartSeries(chart).some((item) => item.key === selection.id);
    } catch {
      return false;
    }
  }
  if (selection.kind === "value") {
    // DG-563: one value stays selected while its series and its x value are in the data.
    const value = readValueSelection(selection.id);
    if (!value || isCardChart(chart)) return false;
    const at = chart.data.columns.findIndex(
      (column) => column.key === chart.encoding.x,
    );
    try {
      return (
        chartSeries(chart).some((item) => item.key === value.series) &&
        chart.data.rows.some((row) => String(row[at]) === String(value.x))
      );
    } catch {
      return false;
    }
  }
  if (selection.kind === "axis")
    return designAxes(chart).some((axis) => axis === selection.id);
  // A frame text stays selected when switched off: its settings entry holds its switch (DG-562).
  return true;
}

/**
 * The colour-vision check: the preview as a person with a colour-vision deficiency sees it
 * (`chart-vision.ts`). A bare icon beside the light and dark preview; pressed while a check is on.
 */
function VisionMenu({
  check,
  onCheck,
}: {
  check: VisionCheck;
  onCheck: (check: VisionCheck) => void;
}) {
  const label =
    check === "off"
      ? VISION_LABELS.menu
      : `${VISION_LABELS.menu}: ${VISION_LABELS[check]}`;
  return (
    <>
      <svg aria-hidden="true" width="0" height="0" className="absolute">
        <defs>
          {(["deuteranopia", "protanopia", "tritanopia"] as const).map((id) => (
            <filter key={id} id={visionFilterId(id)}>
              <feColorMatrix type="matrix" values={visionMatrix(id)} />
            </filter>
          ))}
        </defs>
      </svg>
      <DropdownMenu>
        <WithTooltip label={label} side="top">
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={label}
              data-preview-vision-menu={check}
              // On while a check is on, as the light and dark switch is when pressed.
              className={check === "off" ? undefined : "bg-accent"}
            >
              <Eye aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </WithTooltip>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>{VISION_LABELS.menu}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={check}
            onValueChange={(value) => onCheck(value as VisionCheck)}
          >
            {VISION_CHECKS.map((id) => (
              <DropdownMenuRadioItem
                key={id}
                value={id}
                data-preview-vision-check={id}
              >
                {VISION_LABELS[id]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

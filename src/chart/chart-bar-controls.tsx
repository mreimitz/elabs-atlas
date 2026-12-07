/**
 * DG-555: the hosted chart editor's controls in the page's one bar (`shell/top-bar.tsx`), as a
 * story's are (DG-411): Chart, Data and Source in the centre, in words; Undo and Redo as bare
 * icons left of Done; on a compact bar the same choices in its options menu. They read and
 * drive `chart-editor-bar.ts`; the editor binds the keys (Cmd+Z, Shift+Cmd+Z) itself, so these
 * bind none. They replace the bar the stand-alone editor draws for itself (`chart-editor.tsx`
 * without `host`), never add to it.
 * DG-554: a chart being read has the same switch with Chart and Data in the same places.
 */
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  ToggleGroup,
  ToggleGroupItem,
  Button,
} from "@elabs-ai/components-ui";
import { Redo2, Undo2 } from "lucide-react";
import type { ReactNode } from "react";
import { shortcutLabel } from "../document-editor/toolbar/tools";
import { WithTooltip } from "../shell/with-tooltip";
import { ChartChecksMenuItem } from "./chart-checks-button";
import {
  CHART_READER_VIEWS,
  CHART_VIEWS,
  chartEditorBarActions,
  chartReaderActions,
  useChartEditorBar,
  useChartReader,
  type ChartEditorView,
} from "./chart-editor-bar";

export const CHART_BAR_LABELS = {
  views: "Chart view",
  undo: "Undo",
  redo: "Redo",
} as const;

/** Whether the bar holds the open editor of `path` (its controls show only then). */
export function useChartEditorOpen(path: string | null): boolean {
  return useChartEditorBar((s) => path !== null && s.path === path);
}

/** DG-554: whether the bar's chart is being read, so its reader's views show. */
export function useChartReaderOpen(path: string | null): boolean {
  const reader = useChartReader();
  return path !== null && reader.path === path;
}

/** The top bar's centre group for a chart in Edit. */
export function ChartViewControls() {
  const view = useChartEditorBar((s) => s.view);
  return (
    <ViewSwitch
      view={view}
      views={CHART_VIEWS}
      onView={chartEditorBarActions.setView}
    />
  );
}

/** The same group for a chart being read: the drawing or its numbers, no Source. */
export function ChartReaderViewControls() {
  const { view } = useChartReader();
  return (
    <ViewSwitch
      view={view}
      views={CHART_READER_VIEWS}
      onView={chartReaderActions.setView}
    />
  );
}

function ViewSwitch<V extends ChartEditorView>({
  view,
  views,
  onView,
}: {
  view: V;
  views: readonly (readonly [V, string])[];
  onView: (view: V) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="segmented"
      size="sm"
      aria-label={CHART_BAR_LABELS.views}
      value={view}
      data-slot="chart-view-controls"
      onValueChange={(value) => {
        // A click on the active item sends "": it stays.
        if (value) onView(value as V);
      }}
    >
      {views.map(([id, label]) => (
        <ToggleGroupItem key={id} value={id} data-chart-view={id}>
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/**
 * Undo and Redo, left of Done. `aria-disabled`, not `disabled`: the last undo would drop the
 * focus to <body> (as the story's pair, DG-411).
 */
export function ChartHistoryButtons() {
  const canUndo = useChartEditorBar((s) => s.canUndo);
  const canRedo = useChartEditorBar((s) => s.canRedo);
  const control = (
    which: "undo" | "redo",
    icon: ReactNode,
    can: boolean,
    keys: string,
    shortcut: string,
  ) => (
    <WithTooltip
      label={CHART_BAR_LABELS[which]}
      shortcut={shortcutLabel(shortcut)}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-slot={`chart-${which}`}
        aria-disabled={!can}
        aria-keyshortcuts={keys}
        className="aria-disabled:opacity-50"
        onClick={() => chartEditorBarActions[which]()}
      >
        {icon}
      </Button>
    </WithTooltip>
  );
  return (
    <>
      {control(
        "undo",
        <Undo2 aria-hidden="true" />,
        canUndo,
        "Control+Z Meta+Z",
        "Mod-Z",
      )}
      {control(
        "redo",
        <Redo2 aria-hidden="true" />,
        canRedo,
        "Control+Shift+Z Meta+Shift+Z Control+Y",
        "Shift-Mod-Z",
      )}
    </>
  );
}

/** The views as the compact bar's options menu shows them. */
function ViewMenuItems<V extends ChartEditorView>({
  view,
  views,
  onView,
}: {
  view: V;
  views: readonly (readonly [V, string])[];
  onView: (view: V) => void;
}) {
  return (
    <>
      <DropdownMenuLabel>{CHART_BAR_LABELS.views}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={view}
        onValueChange={(value) => onView(value as V)}
      >
        {views.map(([id, label]) => (
          <DropdownMenuRadioItem key={id} value={id} data-chart-view={id}>
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
    </>
  );
}

/** The reader's views in the compact bar's options menu, first, above a separator. */
export function ChartReaderMenuItems() {
  const { view } = useChartReader();
  return (
    <ViewMenuItems
      view={view}
      views={CHART_READER_VIEWS}
      onView={chartReaderActions.setView}
    />
  );
}

/** The editor's choices in the same place. */
export function ChartEditorMenuItems() {
  const view = useChartEditorBar((s) => s.view);
  const canUndo = useChartEditorBar((s) => s.canUndo);
  const canRedo = useChartEditorBar((s) => s.canRedo);
  return (
    <>
      <ViewMenuItems
        view={view}
        views={CHART_VIEWS}
        onView={chartEditorBarActions.setView}
      />
      <DropdownMenuItem
        data-slot="chart-undo"
        disabled={!canUndo}
        onSelect={() => chartEditorBarActions.undo()}
      >
        <Undo2 aria-hidden="true" />
        {CHART_BAR_LABELS.undo}
      </DropdownMenuItem>
      <DropdownMenuItem
        data-slot="chart-redo"
        disabled={!canRedo}
        onSelect={() => chartEditorBarActions.redo()}
      >
        <Redo2 aria-hidden="true" />
        {CHART_BAR_LABELS.redo}
      </DropdownMenuItem>
      <ChartChecksMenuItem />
      <DropdownMenuSeparator />
    </>
  );
}

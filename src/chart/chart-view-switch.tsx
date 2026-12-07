/**
 * The views of a chart, in words, in the centre of its bar: the editor's, the reader's, and the
 * offline page's (DG-560), which has no editor and loads none of its controls.
 */
import { ToggleGroup, ToggleGroupItem } from "@elabs-ai/components-ui";
import type { ChartEditorView } from "./chart-editor-bar";

export const CHART_VIEWS_LABEL = "Chart view";

export function ChartViewSwitch<V extends ChartEditorView>({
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
      aria-label={CHART_VIEWS_LABEL}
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

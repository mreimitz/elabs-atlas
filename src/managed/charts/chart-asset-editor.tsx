/**
 * DG-555: the chart page in Edit. Its own file so the editor (its inspector, grid and Monaco
 * source view) loads only when a chart is edited (`ChartAssetView` imports it lazily).
 *
 * The editor reads the text the page holds for the chart and reports every new text to it; the
 * page's editing session saves that text as a new revision, as it does for every kind held as
 * text (`managed-editing.ts`). The page's one bar draws the editor's controls (`host`).
 */
import { ChartEditor } from "../../chart/chart-editor";
import { markdownTextActions } from "../editing/use-managed-editing";

export default function ChartAssetEditor({
  path,
  text,
}: {
  readonly path: string;
  readonly text: string;
}) {
  return (
    <ChartEditor
      host={path}
      source={text}
      onChange={markdownTextActions.setText}
    />
  );
}

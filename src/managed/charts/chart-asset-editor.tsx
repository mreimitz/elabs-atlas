/**
 * DG-555: the chart page in Edit. Its own file so the editor (its inspector, grid and Monaco
 * source view) loads only when a chart is edited (`ChartAssetView` imports it lazily).
 *
 * The editor reads the text the page holds for the chart and reports every new text to it; the
 * page's editing session saves that text as a new revision, as it does for every kind held as
 * text (`managed-editing.ts`). The page's one bar draws the editor's controls (`host`).
 *
 * DG-593: the Data view of a chart that reads a table shows the rows of the saved version, read
 * only (`ChartTableRows`).
 */
import { ChartDataTable } from "../../chart/chart-data-table";
import { ChartEditor } from "../../chart/chart-editor";
import { toHash } from "../../routes/use-hash";
import { loadChartDefinition } from "../../spec/chart-source.mjs";
import { managedPath } from "../../state/managed-path";
import { markdownTextActions } from "../editing/use-managed-editing";
import type { ChartVersion } from "./chart-rows";
import { ChartRowsNotes, TableChart } from "./chart-rows-view";

export const CHART_TABLE_ROWS_LABELS = {
  names:
    "People who can open this chart but not the table see no rows, but they can read the column names and values used in its settings.",
  open: "Open the table",
} as const;

export default function ChartAssetEditor({
  path,
  text,
  saved = text,
  version,
}: {
  readonly path: string;
  readonly text: string;
  /** The stored text of `version`. */
  readonly saved?: string;
  readonly version?: ChartVersion;
}) {
  return (
    <ChartEditor
      host={path}
      source={text}
      onChange={markdownTextActions.setText}
      tableData={
        version
          ? (draft) => (
              <ChartTableRows
                target={{ ...version, text: saved }}
                draft={draft}
              />
            )
          : undefined
      }
    />
  );
}

/** The loaded rows as a table, with who sees what of them. */
function ChartTableRows({
  target,
  draft,
}: {
  readonly target: ChartVersion & { readonly text: string };
  readonly draft: string;
}) {
  const ref = loadChartDefinition(draft).chart?.rowsFrom?.ref;
  return (
    <div data-slot="chart-table-rows" className="flex min-w-0 flex-col gap-3">
      <p className="m-0 text-sm text-muted-foreground">
        {CHART_TABLE_ROWS_LABELS.names}
      </p>
      <TableChart target={target} draft={draft} warned>
        {(chart, shown) => (
          <>
            {/* Rows were answered, so this person can open the table. */}
            {shown.answer && ref ? (
              <a
                className="self-start text-sm underline underline-offset-2"
                href={toHash({
                  kind: "doc",
                  path: managedPath(ref.replace(/^ws\//, "")),
                })}
              >
                {CHART_TABLE_ROWS_LABELS.open}
              </a>
            ) : null}
            <ChartDataTable chart={chart} />
            <ChartRowsNotes chart={chart} shown={shown} />
          </>
        )}
      </TableChart>
    </div>
  );
}

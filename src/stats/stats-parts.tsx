/**
 * DG-217: the pieces the three statistics views share: the totals table, the CSV button and
 * the loader's states (the panels' one rule, DG-190: "Loading…", then after 8 seconds "Could
 * not load" with Retry).
 */
import type { ReactNode } from "react";
import { Download } from "lucide-react";
import {
  Button,
  StatePanel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@elabs-ai/components-ui";
import { LoadFailure } from "../managed/load-failure";
import type { TimedLoadState } from "../managed/timed-loader";
import { numberLabel, STATS_LABELS } from "./stats-model";

export interface TotalsRow {
  /** The measure's key: `data-stat` on its row, for the browser proof. */
  id: string;
  label: string;
  value: number;
}

/** A table of 30-day totals: one row per measure. */
export function StatsTotals({
  label,
  rows,
  slot,
}: {
  label: string;
  rows: readonly TotalsRow[];
  slot: string;
}) {
  return (
    <Table aria-label={label} data-slot={slot}>
      <TableHeader>
        <TableRow>
          <TableHead>{STATS_LABELS.metric}</TableHead>
          <TableHead className="text-end">{STATS_LABELS.value}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id} data-stat={row.id}>
            <TableCell>{row.label}</TableCell>
            <TableCell
              className="text-end tabular-nums"
              data-stat-value={row.value}
            >
              {numberLabel(row.value)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** "Download CSV": the table's rows as a file. */
export function CsvButton({
  onDownload,
  slot,
}: {
  onDownload: () => void;
  slot: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      className="self-start"
      data-slot={slot}
      onClick={() => onDownload()}
    >
      <Download aria-hidden="true" />
      {STATS_LABELS.download}
    </Button>
  );
}

/**
 * The loader's body: loading, the failure with Retry, or `children` once the answer is in.
 * `neutral`: Settings draws the failure without red error text (DG-190).
 */
export function StatsLoaded<T>({
  state,
  onRetry,
  neutral = false,
  children,
}: {
  state: TimedLoadState<T>;
  onRetry: () => void;
  neutral?: boolean;
  children: (value: T) => ReactNode;
}) {
  if (state.status === "error")
    return (
      <LoadFailure message={state.error} onRetry={onRetry} neutral={neutral} />
    );
  if (state.status !== "ready" || state.value === null)
    return <StatePanel kind="loading" title={STATS_LABELS.loading} />;
  return <>{children(state.value)}</>;
}

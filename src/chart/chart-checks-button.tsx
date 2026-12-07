/**
 * DG-561: the one entry to the chart checks, in the chart editor's bar between Redo and Done (the
 * place the chart concept gives it, RS-42). A bare icon with the number of things to fix as a
 * filled badge; its name says the number too. It opens and closes the list in the inspector's
 * place (`chart-editor-checks.tsx`). The stand-alone editor draws it itself; on the chart page the
 * shared bar draws `ChartChecksControl`, and a compact bar the menu item, through
 * `chart-editor-bar.ts`.
 */
import { Badge, Button, DropdownMenuItem } from "@elabs-ai/components-ui";
import { ListChecks } from "lucide-react";
import { WithTooltip } from "../shell/with-tooltip";
import { chartEditorBarActions, useChartEditorBar } from "./chart-editor-bar";

/** The entry's name: `count` is null while the source is not a chart that can be checked. */
export const chartChecksLabel = (count: number | null) =>
  count === null
    ? "Checks: the source has a problem"
    : count === 0
      ? "Checks: nothing to fix"
      : `Checks: ${count} to fix`;

export function ChartChecksButton({
  count,
  open,
  onToggle,
}: {
  count: number | null;
  /** The list is shown. */
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <WithTooltip label={chartChecksLabel(count)}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-slot="chart-checks"
        data-count={count ?? undefined}
        aria-expanded={open}
        // Not `disabled`: breaking the source would drop the focus to <body>.
        aria-disabled={count === null}
        className={`relative aria-disabled:opacity-50 ${open ? "bg-accent" : ""}`}
        onClick={() => {
          if (count !== null) onToggle();
        }}
      >
        <ListChecks aria-hidden="true" />
        {count ? (
          <Badge
            variant="secondary"
            aria-hidden="true"
            className="pointer-events-none absolute -end-1 -top-1 h-4 min-w-4 justify-center rounded-full border-0 px-1 text-xs leading-none tabular-nums"
          >
            {count}
          </Badge>
        ) : null}
      </Button>
    </WithTooltip>
  );
}

/** The entry in the chart page's bar, driving the open editor. */
export function ChartChecksControl() {
  const count = useChartEditorBar((s) => s.checks);
  const open = useChartEditorBar((s) => s.checksOpen);
  return (
    <ChartChecksButton
      count={count}
      open={open}
      onToggle={() => chartEditorBarActions.toggleChecks()}
    />
  );
}

/** The same entry in the compact bar's options menu. */
export function ChartChecksMenuItem() {
  const count = useChartEditorBar((s) => s.checks);
  return (
    <DropdownMenuItem
      data-slot="chart-checks"
      disabled={count === null}
      onSelect={() => chartEditorBarActions.toggleChecks()}
    >
      <ListChecks aria-hidden="true" />
      {chartChecksLabel(count)}
    </DropdownMenuItem>
  );
}

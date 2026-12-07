/**
 * DG-562: a drawn chart at a narrow size, in the chart editor's inspector. While a narrow preview
 * is chosen, these settings take the place of the ones that arrange the wide page, so a narrow
 * view never changes it: whether the selected part shows at that size, how its row stands, and
 * where the row comes. The list of parts says whether the size is automatic or adjusted, and has
 * the one action that makes it automatic again.
 */
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button, IconButton } from "@elabs-ai/components-ui";
import type { ChartSize } from "../spec/chart-schema.mjs";
import type { Chart, ChartPart } from "../spec/chart-source.mjs";
import * as edits from "./chart-edit.mjs";
import {
  ActionRow,
  Choices,
  Setting,
  type ApplyEdit,
} from "./chart-editor-fields";
import {
  sizeAdjusted,
  sizeRows,
  type RowFit,
  type SizeRow,
} from "./chart-sizes.mjs";

const PLACES: Record<ChartSize, string> = {
  column: "In a text column",
  phone: "On a phone",
};
const ROW_PLACES: Record<ChartSize, string> = {
  column: "Row in a text column",
  phone: "Row on a phone",
};
const AUTOMATIC: Record<SizeRow["automatic"], string> = {
  beside: "Automatic: key figures and small charts stay side by side.",
  pairs: "Automatic: key figures stand two in a row.",
  stacked: "Automatic: one part under the other.",
};

export const hiddenAt = (part: ChartPart, size: ChartSize) =>
  part.kind !== "card" && part[size] === "hide";

/** The parts in the order of a narrow size, also the ones hidden there. */
export const partsAt = (chart: Chart, size: ChartSize) =>
  sizeRows(chart, size).flatMap((row) => row.parts);

/** The settings of the selected part at a narrow size. */
export function SizePartFields({
  chart,
  part,
  size,
  apply,
}: {
  chart: Chart;
  part: ChartPart;
  size: ChartSize;
  apply: ApplyEdit;
}) {
  const rows = sizeRows(chart, size);
  const row = rows.find((item) => item.parts.some(({ id }) => id === part.id));
  if (!row) return null;
  const shownRows = rows.filter((item) => !item.hidden);
  const place = shownRows.indexOf(row);
  const shown = row.parts.filter((item) => !hiddenAt(item, size));
  // A chart that shows no chart at a size is refused, so it is not offered.
  const lastChart =
    part.kind === "chart" &&
    !chart.parts.some(
      (item) =>
        item.kind === "chart" && item.id !== part.id && !hiddenAt(item, size),
    );
  return (
    <>
      {lastChart ? null : (
        <Setting name={PLACES[size]}>
          <Choices
            label={PLACES[size]}
            value={hiddenAt(part, size) ? "hide" : "show"}
            options={[
              { value: "show", label: "Show" },
              { value: "hide", label: "Hide" },
            ]}
            onChange={(value) =>
              apply((now) => edits.setPart(now, part.id, { [size]: value }))
            }
          />
        </Setting>
      )}
      {shown.length > 1 ? (
        <Setting name={ROW_PLACES[size]}>
          <div data-size-row={row.fit ?? "automatic"}>
            <Choices<RowFit | "automatic">
              label={ROW_PLACES[size]}
              value={row.fit ?? "automatic"}
              options={[
                { value: "automatic", label: "Automatic" },
                { value: "beside", label: "Side by side" },
                { value: "stacked", label: "Stacked" },
              ]}
              onChange={(fit) =>
                apply((now) =>
                  edits.setSizeRow(
                    now,
                    size,
                    part.id,
                    fit === "automatic" ? null : fit,
                  ),
                )
              }
            />
            <p className="m-0 pt-2 text-xs text-muted-foreground">
              {AUTOMATIC[row.automatic]}
            </p>
          </div>
        </Setting>
      ) : null}
      {place >= 0 && shownRows.length > 1 ? (
        <ActionRow>
          <IconButton
            label="Move row up"
            icon={<ArrowUp aria-hidden="true" />}
            variant="ghost"
            size="icon-sm"
            disabled={place === 0}
            data-move-row="up"
            onClick={() =>
              apply((now) => edits.moveSizeRow(now, size, part.id, -1))
            }
          />
          <IconButton
            label="Move row down"
            icon={<ArrowDown aria-hidden="true" />}
            variant="ghost"
            size="icon-sm"
            disabled={place === shownRows.length - 1}
            data-move-row="down"
            onClick={() =>
              apply((now) => edits.moveSizeRow(now, size, part.id, 1))
            }
          />
        </ActionRow>
      ) : null}
    </>
  );
}

/** Under the list of parts: whether the size is automatic, and the way back when it is not. */
export function SizeState({
  chart,
  size,
  apply,
}: {
  chart: Chart;
  size: ChartSize;
  apply: ApplyEdit;
}) {
  const adjusted = sizeAdjusted(chart, size);
  const where = PLACES[size];
  return (
    <div
      data-size-state={adjusted ? "adjusted" : "automatic"}
      className="flex items-center justify-between gap-3"
    >
      <p className="m-0 text-xs text-muted-foreground">
        {adjusted
          ? `${where}: adjusted. The wide page stays as it is.`
          : `${where}: automatic. Select a part to change it here only.`}
      </p>
      {adjusted ? (
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          data-size-reset=""
          onClick={() => apply((now) => edits.resetSize(now, size))}
        >
          Use automatic
        </Button>
      ) : null}
    </div>
  );
}

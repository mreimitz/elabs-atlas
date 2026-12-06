/**
 * DG-555: the "Columns" section of the chart inspector: which data columns the chart draws
 * (its `encoding`), named in the form's own words (chart-encoding.mjs, `encodingRoles`): a
 * scatter's horizontal and vertical numbers, a bar chart's categories and values, a heat
 * grid's rows. Every pick is one `setEncoding` edit, so it is undoable, keeps the author's
 * text and is saved as a revision; a pick that cannot draw is refused under the section.
 */
import { useState } from "react";
import {
  FieldRow,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import type { Chart } from "../spec/chart-source.mjs";
import * as edits from "./chart-edit.mjs";
import { encodingRoles } from "./chart-encoding.mjs";
import { Refusal } from "./chart-editor-cards";
import {
  Section,
  Setting,
  SwitchRow,
  type ApplyEdit,
} from "./chart-editor-fields";

const NO_SERIES = "__none__";

/** The columns the chart draws; nothing for a form no library chart draws. */
export function ColumnsSection({
  chart,
  apply,
}: {
  chart: Chart;
  apply: ApplyEdit;
}) {
  const [refusal, setRefusal] = useState<string | null>(null);
  const roles = encodingRoles(chart);
  if (!roles) return null;
  const { encoding } = chart;
  const set = (patch: Parameters<typeof edits.setEncoding>[1]) => {
    const refused = apply((now) => edits.setEncoding(now, patch));
    setRefusal(
      refused ? (refused[0]?.message ?? "This cannot be drawn.") : null,
    );
  };
  const valueNames = roles.y.many
    ? roles.y.columns.map((column) => column.label)
    : [roles.y.label];
  return (
    <Section
      title="Columns"
      names={[
        "Columns",
        roles.x?.label ?? "",
        roles.y.label,
        roles.series?.label ?? "",
        ...valueNames,
      ].filter(Boolean)}
    >
      {roles.x ? (
        <Setting name={roles.x.label}>
          <FieldRow
            label={roles.x.label}
            description={roles.x.help ?? undefined}
          >
            <Select value={encoding.x} onValueChange={(x) => set({ x })}>
              <SelectTrigger data-encoding="x">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roles.x.columns.map((column) => (
                  <SelectItem
                    key={column.key}
                    value={column.key}
                    data-column={column.key}
                  >
                    {column.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
      ) : null}
      {roles.y.many ? (
        <Setting name={roles.y.label}>
          <fieldset
            data-encoding="y"
            className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
          >
            <legend className="mb-2 text-sm font-medium">
              {roles.y.label}
            </legend>
            {roles.y.help ? (
              <p className="m-0 text-xs text-muted-foreground">
                {roles.y.help}
              </p>
            ) : null}
            {roles.y.columns.map((column) => (
              <div key={column.key} data-encoding-value={column.key}>
                <SwitchRow
                  label={column.label}
                  checked={encoding.y.includes(column.key)}
                  onChange={(on) =>
                    set({
                      y: on
                        ? // In the data's column order, so the series keep their colours.
                          roles.y.columns
                            .map((item) => item.key)
                            .filter(
                              (key) =>
                                key === column.key || encoding.y.includes(key),
                            )
                        : encoding.y.filter((key) => key !== column.key),
                    })
                  }
                />
              </div>
            ))}
          </fieldset>
        </Setting>
      ) : (
        <Setting name={roles.y.label}>
          <FieldRow
            label={roles.y.label}
            description={roles.y.help ?? undefined}
          >
            <Select
              value={encoding.y[0]}
              onValueChange={(key) => set({ y: [key] })}
            >
              <SelectTrigger data-encoding="y">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roles.y.columns.map((column) => (
                  <SelectItem
                    key={column.key}
                    value={column.key}
                    data-column={column.key}
                  >
                    {column.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
      )}
      {roles.series ? (
        <Setting name={roles.series.label}>
          <FieldRow
            label={roles.series.label}
            description={roles.series.help ?? undefined}
          >
            <Select
              value={encoding.series ?? NO_SERIES}
              onValueChange={(key) =>
                set({ series: key === NO_SERIES ? null : key })
              }
            >
              <SelectTrigger data-encoding="series">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_SERIES} data-column={NO_SERIES}>
                  None, one per value column
                </SelectItem>
                {roles.series.columns.map((column) => (
                  <SelectItem
                    key={column.key}
                    value={column.key}
                    data-column={column.key}
                  >
                    {column.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
      ) : null}
      <Refusal message={refusal} />
    </Section>
  );
}

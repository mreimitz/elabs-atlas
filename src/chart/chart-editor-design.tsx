/**
 * DG-555: the "Drawing" section of the chart inspector. It offers the drawing options of
 * `design` that the chart's form reads (chart-design-options.mjs): the common ones open, the
 * rare ones behind "More". The search at the top of the inspector finds each by its name and
 * opens "More" while it is on. A form the library does not draw (a key-figure card, the line
 * form beyond its curve) shows only what it reads, or no section at all. An option that names
 * a data column (colour, size, group by a column) is a pick of the columns of its types. A
 * selected axis shows only its own options (`AxisFields`).
 */
import {
  FieldRow,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import type { ChartDiagnostic, Chart } from "../spec/chart-source.mjs";
import * as edits from "./chart-edit.mjs";
import {
  checkDesignValue,
  designChoice,
  designAxisOptions,
  designColumnChoices,
  designOptionsFor,
  designValue,
  type DesignAxis,
  type DesignOption,
} from "./chart-design-options.mjs";
import {
  More,
  Section,
  Setting,
  SwitchRow,
  TextField,
  type ApplyEdit,
} from "./chart-editor-fields";

/** A value written by hand that none of the choices holds. */
const WRITTEN = "__written__";
/** A column option left out: no column is named. */
const NO_COLUMN = "__none__";

const refusal = (message: string): ChartDiagnostic[] => [
  { code: "out-of-range", severity: "error", path: "design", message },
];

function DesignField({
  chart,
  option,
  apply,
}: {
  chart: Chart;
  option: DesignOption;
  apply: ApplyEdit;
}) {
  const value = designValue(chart, option);
  const set = (next: unknown) => {
    const wrong = checkDesignValue(option, next, chart);
    if (wrong) return refusal(wrong);
    return apply((now) => edits.setDesign(now, option.path, next), option.id);
  };
  if (option.kind === "switch")
    return (
      <SwitchRow
        label={option.label}
        checked={value === true}
        onChange={(on) => set(on ? true : undefined)}
      />
    );
  if (option.kind === "number" || option.kind === "text")
    return (
      <TextField
        label={option.label}
        description={option.help}
        numeric={option.kind === "number"}
        placeholder="Automatic"
        value={
          typeof value === "string" || typeof value === "number"
            ? String(value)
            : ""
        }
        commit={(text) =>
          set(
            text.trim() === ""
              ? undefined
              : option.kind === "number"
                ? Number(text)
                : text.trim(),
          )
        }
      />
    );
  if (option.kind === "column") {
    const columns = designColumnChoices(chart, option);
    const known = columns.some((column) => column.key === value);
    return (
      <FieldRow label={option.label} description={option.help}>
        <Select
          value={
            value === undefined ? NO_COLUMN : known ? String(value) : WRITTEN
          }
          onValueChange={(key) => set(key === NO_COLUMN ? undefined : key)}
        >
          <SelectTrigger data-design={option.id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {value !== undefined && !known ? (
              <SelectItem value={WRITTEN} disabled>
                As written in the source
              </SelectItem>
            ) : null}
            <SelectItem value={NO_COLUMN} data-choice={NO_COLUMN}>
              None
            </SelectItem>
            {columns.map((column) => (
              <SelectItem
                key={column.key}
                value={column.key}
                data-choice={column.key}
              >
                {column.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldRow>
    );
  }
  const chosen = designChoice(option, value);
  return (
    <FieldRow label={option.label} description={option.help}>
      <Select
        value={chosen?.id ?? WRITTEN}
        onValueChange={(id) => {
          const pick = option.choices?.find((item) => item.id === id);
          if (pick) set(pick.value);
        }}
      >
        <SelectTrigger data-design={option.id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {chosen ? null : (
            <SelectItem value={WRITTEN} disabled>
              As written in the source
            </SelectItem>
          )}
          {option.choices?.map((item) => (
            <SelectItem key={item.id} value={item.id} data-choice={item.id}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FieldRow>
  );
}

/** The options of one selected axis, all open: the axis is what the author chose to edit. */
export function AxisFields({
  chart,
  axis,
  apply,
}: {
  chart: Chart;
  axis: DesignAxis;
  apply: ApplyEdit;
}) {
  return (
    <>
      {designAxisOptions(chart, axis).map((option) => (
        <Setting key={option.id} name={option.label}>
          <DesignField chart={chart} option={option} apply={apply} />
        </Setting>
      ))}
    </>
  );
}

/** The drawing options the chart's form reads; nothing when it reads none. */
export function DesignSection({
  chart,
  apply,
}: {
  chart: Chart;
  apply: ApplyEdit;
}) {
  const options = designOptionsFor(chart);
  if (options.length === 0) return null;
  const field = (option: DesignOption) => (
    <Setting key={option.id} name={option.label}>
      <DesignField chart={chart} option={option} apply={apply} />
    </Setting>
  );
  const common = options.filter((option) => !option.more);
  const rare = options.filter((option) => option.more);
  return (
    <Section
      title="Drawing"
      names={["Drawing", ...options.map((option) => option.label)]}
    >
      {common.map(field)}
      {rare.length > 0 ? (
        <More holds={rare.map((option) => option.label)}>
          {rare.map(field)}
        </More>
      ) : null}
    </Section>
  );
}

/**
 * DG-565: the inspector's "Tree" section, on a chart of form driver-tree or tree: the column
 * naming each item's parent, on a driver tree the column of the operators, the units, and
 * which way the tree grows (a plain tree works nothing out, so it has no operator).
 * Every change is one `patchTree` edit (src/chart/chart-edit.mjs); the format is
 * src/spec/chart-tree.mjs. The items are the chart's x column, set in Data as on any chart.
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
import {
  PLAIN_TREE_FORM,
  isTreeForm,
  type TreeDirection,
} from "../spec/chart-tree.mjs";
import * as edits from "./chart-edit.mjs";
import {
  Choices,
  Section,
  Setting,
  type ApplyEdit,
} from "./chart-editor-fields";
import { Refusal } from "./chart-editor-cards";

const NONE = "__none__";

export function TreeSection({
  chart,
  apply,
}: {
  chart: Chart;
  apply: ApplyEdit;
}) {
  const [refusal, setRefusal] = useState<string | null>(null);
  if (!isTreeForm(chart.form) || !chart.tree) return null;
  const tree = chart.tree;
  const plain = chart.form === PLAIN_TREE_FORM;
  const choose = (next: Record<string, unknown>) => {
    const refused = apply((now) => edits.patchTree(now, next));
    setRefusal(refused ? (refused[0]?.message ?? "This cannot be set.") : null);
  };
  const texts = chart.data.columns.filter(
    (column) => column.type === "text" && column.key !== chart.encoding.x,
  );
  const column = (
    field: "parent" | "operator" | "unit",
    label: string,
    description: string,
    none: string | null,
  ) => (
    <Setting name={label}>
      <FieldRow label={label} description={description}>
        <Select
          value={tree[field] ?? NONE}
          onValueChange={(key) =>
            choose({ [field]: key === NONE ? undefined : key })
          }
        >
          <SelectTrigger data-tree-column={field}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {none === null ? null : (
              <SelectItem value={NONE}>{none}</SelectItem>
            )}
            {texts.map((text) => (
              <SelectItem key={text.key} value={text.key}>
                {text.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldRow>
    </Setting>
  );
  return (
    <Section
      title="Tree"
      names={
        plain
          ? ["Tree", "Parent", "Unit", "Grows"]
          : ["Tree", "Parent", "Operator", "Unit", "Grows"]
      }
    >
      {column(
        "parent",
        "Parent",
        plain
          ? "The column naming the item each row sits under; empty on the top item."
          : "The column naming the item each row adds to; empty on the top item.",
        null,
      )}
      {plain
        ? null
        : column(
            "operator",
            "Operator",
            "How each item adds to its parent: + − × ÷. Empty cells add, or multiply among items that multiply.",
            "All add",
          )}
      {column(
        "unit",
        "Unit",
        "Each item's own unit, such as € or %.",
        "No unit",
      )}
      <Setting name="Grows">
        <Choices<TreeDirection>
          label="Grows"
          value={tree.direction}
          options={[
            { value: "down", label: "Down" },
            { value: "right", label: "Right" },
          ]}
          onChange={(direction) =>
            choose({ direction: direction === "down" ? undefined : direction })
          }
        />
      </Setting>
      <Refusal message={refusal} />
    </Section>
  );
}

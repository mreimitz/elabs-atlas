/**
 * DG-566: the inspector's "Map" section, on a chart of form filled-map only: the borders it is
 * drawn on, its colour scale (steps, their number or their own bounds, or smooth), and in More
 * the circles sized by a column, the region names, the locator map and what it frames. Every
 * change is one `patchMap` edit (src/chart/chart-edit.mjs); the format is
 * src/spec/chart-map.mjs.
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
import type { Chart, ChartDiagnostic } from "../spec/chart-source.mjs";
import {
  MAP_FORM,
  MAP_LIMITS,
  normalMap,
  type MapFit,
  type MapScale,
} from "../spec/chart-map.mjs";
import * as edits from "./chart-edit.mjs";
import {
  Choices,
  More,
  Section,
  Setting,
  SwitchRow,
  TextField,
  type ApplyEdit,
} from "./chart-editor-fields";
import { Refusal } from "./chart-editor-cards";

const NONE = "__none__";

/** Bounds typed as "10, 20, 50": a list of numbers, or a refusal in words. */
function readBreaks(text: string): number[] | null | ChartDiagnostic[] {
  if (text.trim() === "") return null;
  const values = text
    .split(/[,;\s]+/)
    .filter(Boolean)
    .map(Number);
  return values.every(Number.isFinite)
    ? values
    : [
        {
          code: "bad-cell",
          severity: "error",
          path: "map.breaks",
          message: "Type numbers, separated by commas.",
        },
      ];
}

export function MapSection({
  chart,
  apply,
}: {
  chart: Chart;
  apply: ApplyEdit;
}) {
  const [refusal, setRefusal] = useState<string | null>(null);
  if (chart.form !== MAP_FORM) return null;
  const map = chart.map ?? normalMap();
  const patch = (next: Record<string, unknown>, key?: string) =>
    apply((now) => edits.patchMap(now, next), key);
  const choose = (next: Record<string, unknown>) => {
    const refused = patch(next);
    setRefusal(refused ? (refused[0]?.message ?? "This cannot be set.") : null);
  };
  const numbers = chart.data.columns.filter(
    (column) => column.type === "number" && column.key !== chart.encoding.x,
  );
  return (
    <Section
      title="Map"
      names={[
        "Map",
        "Borders",
        "Scale",
        "Steps",
        "Bounds",
        "Circles",
        "Region names",
        "Locator map",
        "Frame",
      ]}
    >
      <Setting name="Borders">
        <TextField
          label="Borders"
          value={map.layer}
          placeholder="world"
          description="world for the countries, or a country's three-letter code, such as DEU, for its regions. The borders draw once Atlas serves them."
          commit={(text) =>
            patch(
              { layer: text.trim() === "" ? undefined : text.trim() },
              "map-layer",
            )
          }
        />
      </Setting>
      <Setting name="Scale">
        <Choices<MapScale>
          label="Scale"
          value={map.scale}
          options={[
            { value: "steps", label: "Steps" },
            { value: "continuous", label: "Smooth" },
          ]}
          onChange={(scale) =>
            choose(
              scale === "continuous"
                ? { scale }
                : { scale: undefined, steps: undefined, breaks: undefined },
            )
          }
        />
      </Setting>
      {map.scale === "steps" && map.breaks === null ? (
        <Setting name="Steps">
          <TextField
            label="Steps"
            numeric
            value={String(map.steps ?? MAP_LIMITS.defaultSteps)}
            description={`How many colours the values fall into, ${MAP_LIMITS.minSteps} to ${MAP_LIMITS.maxSteps}.`}
            commit={(text) =>
              text.trim() === ""
                ? patch({ steps: undefined }, "map-steps")
                : patch({ steps: Number(text) }, "map-steps")
            }
          />
        </Setting>
      ) : null}
      {map.scale === "steps" ? (
        <Setting name="Bounds">
          <TextField
            label="Bounds"
            value={(map.breaks ?? []).join(", ")}
            placeholder="Even steps"
            description="Your own bounds between the steps, lowest first, such as 10, 20, 50."
            commit={(text) => {
              const breaks = readBreaks(text);
              if (Array.isArray(breaks) && typeof breaks[0] === "object")
                return breaks as ChartDiagnostic[];
              return patch(
                { breaks: breaks === null ? undefined : breaks },
                "map-breaks",
              );
            }}
          />
        </Setting>
      ) : null}
      <More>
        <Setting name="Circles">
          <FieldRow
            label="Circles"
            description="A circle on each region, sized by a second number."
          >
            <Select
              value={map.symbols ?? NONE}
              onValueChange={(key) =>
                choose({ symbols: key === NONE ? undefined : key })
              }
            >
              <SelectTrigger data-map-symbols="">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>No circles</SelectItem>
                {numbers.map((column) => (
                  <SelectItem key={column.key} value={column.key}>
                    {column.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
        <Setting name="Region names">
          <SwitchRow
            label="Region names"
            checked={map.labels === "auto"}
            onChange={(on) => choose({ labels: on ? undefined : "off" })}
          />
        </Setting>
        <Setting name="Locator map">
          <SwitchRow
            label="Locator map"
            checked={map.inset === "locator"}
            onChange={(on) => choose({ inset: on ? "locator" : undefined })}
          />
        </Setting>
        <Setting name="Frame">
          <Choices<MapFit>
            label="Frame"
            value={map.fit}
            options={[
              { value: "data", label: "Regions with data" },
              { value: "all", label: "All regions" },
            ]}
            onChange={(fit) =>
              choose({ fit: fit === "data" ? undefined : fit })
            }
          />
        </Setting>
      </More>
      <Refusal message={refusal} />
    </Section>
  );
}

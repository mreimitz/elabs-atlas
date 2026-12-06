/**
 * DG-555: the walkthrough of a chart, as a numbered line of steps under the sheet. Choosing a
 * step shows the chart in that step's state; "add" makes a step from what the sheet shows now.
 * The chosen step is renamed in the inspector; here it is moved and removed. A key-figure card
 * chart has nothing a step could change, so the line says its steps are words only.
 */
import { ArrowLeft, ArrowRight, Plus, Trash2 } from "lucide-react";
import { Button, IconButton } from "@elabs-ai/components-ui";
import { isCardChart } from "../spec/chart-card-source.mjs";
import type { Chart } from "../spec/chart-source.mjs";
import * as edits from "./chart-edit.mjs";
import type { ApplyEdit } from "./chart-editor-inspector";

export interface ChartStepLineProps {
  chart: Chart;
  stepId: string | null;
  onStep: (stepId: string | null) => void;
  apply: ApplyEdit;
}

export function ChartStepLine({
  chart,
  stepId,
  onStep,
  apply,
}: ChartStepLineProps) {
  const index = chart.steps.findIndex((step) => step.id === stepId);
  const add = () => {
    const before = new Set(chart.steps.map((step) => step.id));
    let added: string | undefined;
    const refused = apply((now) => {
      const result = edits.addStep(now, edits.shownState(now, stepId), {
        after: stepId,
        title: `Step ${now.steps.length + 1}`,
      });
      added = result.chart?.steps.find((step) => !before.has(step.id))?.id;
      return result;
    });
    if (!refused && added) onStep(added);
  };
  // A card chart has no marks or emphasis for a step to change: its steps are words only.
  const cards = isCardChart(chart);
  return (
    <nav
      aria-label="Walkthrough"
      data-part="chart-step-line"
      className="flex flex-wrap items-center gap-1"
    >
      <span className="me-2 text-xs font-semibold text-muted-foreground">
        Walkthrough
      </span>
      <Button
        variant={stepId === null || index < 0 ? "secondary" : "ghost"}
        size="sm"
        aria-pressed={stepId === null || index < 0}
        data-step=""
        onClick={() => onStep(null)}
      >
        Whole chart
      </Button>
      <ol className="m-0 flex list-none flex-wrap items-center gap-1 p-0">
        {chart.steps.map((step, at) => (
          <li key={step.id}>
            <Button
              variant={step.id === stepId ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={step.id === stepId}
              data-step={step.id}
              onClick={() => onStep(step.id)}
            >
              <span className="tabular-nums text-muted-foreground">
                {at + 1}
              </span>
              {step.title || "Untitled"}
            </Button>
          </li>
        ))}
      </ol>
      <IconButton
        label={
          cards ? "Add a step" : "Add a step from the chart as it looks now"
        }
        icon={<Plus aria-hidden="true" />}
        variant="ghost"
        size="icon-sm"
        data-step-add=""
        onClick={add}
      />
      {cards ? (
        <span data-step-cards="" className="text-xs text-muted-foreground">
          A step adds a title and a narration. The cards stay the same.
        </span>
      ) : null}
      {index >= 0 && stepId ? (
        <span className="ms-auto flex items-center gap-1">
          <IconButton
            label="Move the step earlier"
            icon={<ArrowLeft aria-hidden="true" />}
            variant="ghost"
            size="icon-sm"
            disabled={index === 0}
            data-step-move="earlier"
            onClick={() => apply((now) => edits.moveStep(now, stepId, -1))}
          />
          <IconButton
            label="Move the step later"
            icon={<ArrowRight aria-hidden="true" />}
            variant="ghost"
            size="icon-sm"
            disabled={index === chart.steps.length - 1}
            data-step-move="later"
            onClick={() => apply((now) => edits.moveStep(now, stepId, 1))}
          />
          <IconButton
            label="Remove the step"
            icon={<Trash2 aria-hidden="true" />}
            variant="ghost"
            size="icon-sm"
            data-step-remove=""
            onClick={() => {
              if (!apply((now) => edits.removeStep(now, stepId))) onStep(null);
            }}
          />
        </span>
      ) : null}
    </nav>
  );
}

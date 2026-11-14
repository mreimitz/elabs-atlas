/**
 * DG-139 step 7: the embed inspector's section, drawn from the pure model (`inspector.ts`). It
 * reuses the document side panel's layout (the fields panel's heading and text classes) and the
 * published controls. A story's steps are one single-choice group (the arrow keys move between
 * them, Enter or a click chooses) with DG-138's step thumbnail (`useFigure` with the step); a
 * read-only editor sees the same list with the steps disabled.
 */
import { useRef } from "react";
import {
  Badge,
  Button,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import { OVERRIDE_LABELS } from "../figures/override";
import { useFigure, type FigurePart } from "../figures/render-figure";
import type { Inspected, StepChoice } from "./inspector";

export const INSPECTOR_LABELS = {
  heading: "Embed",
  restricted: "restricted",
  lens: "Lens",
  step: "Step",
  steps: "Steps",
  override: "Override",
  noOverride: "None",
  overrideCurrent: "Source unchanged",
  openSource: "Open source",
  noId: "This step has no id, so it cannot be named here.",
  loadingSteps: "Loading steps…",
  noSteps: "This story has no steps.",
  stepsFailed: "The steps could not be read.",
  unresolved: "Not resolved yet",
} as const;

const L = INSPECTOR_LABELS;

const STATE_WORDS: Record<string, string> = {
  unresolved: L.unresolved,
  cycle: "Includes itself",
  "too-deep": "Nested too deeply",
  "over-budget": "Over the size limit",
  catalog: "Catalog entry",
};

/** What the steps list shows while the story loads. */
export type StepsState = "ready" | "loading" | "failed";

/** A step's value in the group: its id, or its number when it has none (never choosable). */
function stepValue(step: StepChoice): string {
  return step.id ?? `#${step.number}`;
}

function StepOption({
  part,
  step,
  disabled,
}: {
  part: FigurePart | null;
  step: StepChoice;
  disabled: boolean;
}) {
  const target = useRef<HTMLButtonElement>(null);
  const state = useFigure(
    part ? { part, lens: "technical", step: step.id ?? step.number } : null,
    target,
  );
  return (
    <ToggleGroupItem
      ref={target}
      value={stepValue(step)}
      data-slot="inspector-step"
      data-step={step.number}
      size="sm"
      className="h-auto w-full justify-start gap-2 py-1 text-left whitespace-normal"
      disabled={disabled || !step.choosable}
      title={step.choosable ? undefined : L.noId}
    >
      {state.status === "ready" ? (
        <img
          src={state.figure.url}
          alt=""
          width={state.figure.width}
          height={state.figure.height}
          decoding="async"
          className="block h-8 w-auto max-w-16 shrink-0 rounded-sm border"
        />
      ) : null}
      <span className="min-w-0 break-words">{step.title}</span>
    </ToggleGroupItem>
  );
}

export function EmbedInspectorView({
  model,
  part,
  stepsState = "ready",
  readOnly,
  onChoose,
}: {
  model: Inspected;
  /** The target part, for the step thumbnails. */
  part: FigurePart | null;
  stepsState?: StepsState;
  readOnly: boolean;
  /** Called with the chosen step id; the caller applies the one edit. */
  onChoose: (id: string) => void;
}) {
  const selectedStep = model.restricted
    ? undefined
    : model.steps?.find((step) => step.selected);
  return (
    <section
      aria-label={L.heading}
      data-slot="document-embed-inspector"
      className="flex flex-col gap-3"
    >
      <h2 className="text-body font-medium">{L.heading}</h2>
      {model.restricted ? (
        <p className="text-body text-muted-foreground">{L.restricted}</p>
      ) : (
        <>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-body">
            <dt className="text-muted-foreground">
              {model.directive.charAt(0).toUpperCase() +
                model.directive.slice(1)}
            </dt>
            <dd className="m-0 min-w-0 break-words">
              {model.target?.title ?? STATE_WORDS[model.state] ?? L.unresolved}
            </dd>
            <dt className="text-muted-foreground">{L.lens}</dt>
            <dd className="m-0">{model.lens}</dd>
            {model.override === "unchecked" ? null : (
              <>
                <dt className="text-muted-foreground">{L.override}</dt>
                <dd className="m-0">
                  {model.override === "source-changed" ? (
                    <Badge variant="warning">
                      {OVERRIDE_LABELS.sourceChanged}
                    </Badge>
                  ) : model.override === "current" ? (
                    L.overrideCurrent
                  ) : (
                    L.noOverride
                  )}
                </dd>
              </>
            )}
          </dl>
          {model.directive === "story" && model.target ? (
            <div className="flex flex-col gap-1">
              <h3 className="text-body font-medium">{L.steps}</h3>
              {stepsState === "loading" ? (
                <p className="text-body text-muted-foreground">
                  {L.loadingSteps}
                </p>
              ) : stepsState === "failed" ? (
                <p className="text-body text-muted-foreground">
                  {L.stepsFailed}
                </p>
              ) : model.steps && model.steps.length ? (
                <ToggleGroup
                  type="single"
                  orientation="vertical"
                  aria-label={L.step}
                  value={selectedStep ? stepValue(selectedStep) : ""}
                  onValueChange={(value) => {
                    const step = model.steps?.find(
                      (entry) => stepValue(entry) === value,
                    );
                    if (step?.choosable && step.id) onChoose(step.id);
                  }}
                  className="flex max-h-48 flex-col items-stretch gap-1 overflow-y-auto"
                >
                  {model.steps.map((step) => (
                    <StepOption
                      key={step.number}
                      part={part}
                      step={step}
                      disabled={readOnly}
                    />
                  ))}
                </ToggleGroup>
              ) : (
                <p className="text-body text-muted-foreground">{L.noSteps}</p>
              )}
            </div>
          ) : null}
          {model.route ? (
            <Button
              asChild
              variant="link"
              size="sm"
              className="self-start px-0"
            >
              <a href={model.route}>{L.openSource}</a>
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}

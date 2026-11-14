/**
 * DG-196: the Layout step, the chart's place on the page: its width (a share of the text
 * width), its position beside the text when narrower, and its height.
 */
import { Accordion, Input } from "@elabs-ai/components-ui";
import { Field, LabelledChoices, Section } from "./controls";
import { CHART_EDITOR_LABELS as L } from "./labels";
import { CHART_ALIGNS, CHART_SIZE_LIMITS, type ChartStepProps } from "./model";

export function LayoutStep({
  id,
  draft,
  update,
  open,
  onOpen,
}: ChartStepProps & { open: string[]; onOpen: (open: string[]) => void }) {
  return (
    <Accordion
      type="multiple"
      value={open}
      onValueChange={onOpen}
      data-slot="atlas-chart-editor-layout"
    >
      <Section name="size" title={L.parts.size}>
        <Field id={`${id}-width`} label={L.size.width}>
          <Input
            id={`${id}-width`}
            type="number"
            inputMode="numeric"
            min={CHART_SIZE_LIMITS.width[0]}
            max={CHART_SIZE_LIMITS.width[1]}
            placeholder="100"
            aria-describedby={`${id}-width-hint`}
            value={draft.width.endsWith("%") ? draft.width.slice(0, -1) : ""}
            onChange={({ currentTarget: { value } }) =>
              update((d) => ({ ...d, width: value ? `${value}%` : "" }))
            }
          />
        </Field>
        <p
          id={`${id}-width-hint`}
          className="text-caption text-muted-foreground"
        >
          {L.size.widthHint}
        </p>
        <LabelledChoices
          name="chart-align"
          label={L.size.align}
          value={draft.align}
          options={CHART_ALIGNS.map((v) => ({
            value: v,
            label: L.size[v],
            disabled: !draft.width,
          }))}
          onChange={(v) => update((d) => ({ ...d, align: v }))}
        />
        <Field id={`${id}-height`} label={L.size.height}>
          <Input
            id={`${id}-height`}
            type="number"
            inputMode="numeric"
            min={CHART_SIZE_LIMITS.height[0]}
            max={CHART_SIZE_LIMITS.height[1]}
            step={10}
            aria-describedby={`${id}-height-hint`}
            value={draft.height}
            onChange={({ currentTarget: { value } }) =>
              update((d) => ({ ...d, height: value }))
            }
          />
        </Field>
        <p
          id={`${id}-height-hint`}
          className="text-caption text-muted-foreground"
        >
          {L.size.heightHint}
        </p>
      </Section>
    </Accordion>
  );
}

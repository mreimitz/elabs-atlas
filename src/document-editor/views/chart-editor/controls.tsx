/**
 * DG-196: the chart editor's small controls, shared by its steps: a labelled field, a row of
 * exclusive choices, a switch with its label, a number field, the palette swatches, and a
 * section (one accordion item of the Refine, Annotate and Layout steps).
 */
import {
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  FieldRow,
  Input,
  Label,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
  type ColorToken,
} from "@elabs-ai/components-ui";
import type { ReactElement, ReactNode } from "react";
import { CHART_COLOR_TOKENS } from "../../../../server/managed/chart-head.mjs";

/**
 * A labelled field. `FieldRow` ties its label to the control's own `id`, which every call
 * site sets to the `id` given here.
 */
export function Field({
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactElement<{ id?: string }>;
}) {
  return (
    <FieldRow label={label} className="min-w-0">
      {children}
    </FieldRow>
  );
}

/** A switch with its label beside it. */
export function SwitchField({
  id,
  label,
  checked,
  onChange,
  ...data
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  [data: `data-${string}`]: string | undefined;
}) {
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} {...data} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
}

/** A number field: an empty or unreadable value is `undefined`. */
export function NumberField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: number | undefined;
  onChange: (n: number | undefined) => void;
}) {
  return (
    <Field id={id} label={label}>
      <Input
        id={id}
        type="number"
        value={value ?? ""}
        onChange={(e) => {
          const n = Number(e.currentTarget.value);
          onChange(
            e.currentTarget.value === "" || !Number.isFinite(n) ? undefined : n,
          );
        }}
      />
    </Field>
  );
}

/** The `ColorPicker` swatches: the chart palette, in token order. */
export const CHART_SWATCHES = Array.from(
  { length: CHART_COLOR_TOKENS },
  (_, i) => `chart-${i + 1}` as ColorToken,
);
/** A palette token's number (`chart-5` is 5), or null for anything else. */
export const swatchNumber = (token: string) => {
  const n = Number(/^chart-(\d+)$/.exec(token)?.[1]);
  return Number.isInteger(n) && n >= 1 && n <= CHART_COLOR_TOKENS ? n : null;
};

/** The empty choice of a `Select` (Radix rejects an empty item value), mapped back to "". */
export const NONE = "__none__";

/**
 * A row of small exclusive choices (orientation, stacking, placement…): the house segmented
 * control. Each item's click calls `onChange`, as the hand-made buttons did, so picking the
 * selected choice again still writes it (a scale's Neutral tone adds the Tone column).
 */
export interface ChoicesProps<T extends string> {
  value: T;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  label: string;
  name: string;
}

export function Choices<T extends string>({
  value,
  options,
  onChange,
  label,
  name,
}: ChoicesProps<T>) {
  return (
    <ToggleGroup
      type="single"
      variant="segmented"
      size="sm"
      value={value}
      aria-label={label}
      data-choices={name}
      className="flex-wrap self-start"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          data-value={option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** A labelled row of choices: the label names the group. */
export function LabelledChoices<T extends string>(props: ChoicesProps<T>) {
  return (
    <div className="flex flex-col gap-2">
      <Label asChild>
        <span>{props.label}</span>
      </Label>
      <Choices {...props} />
    </div>
  );
}

/**
 * One section of a step: an accordion item (the step's `Accordion` holds which are open). The
 * item carries `data-section` and its trigger `data-section-trigger`, the hooks the preview's
 * clicks and the tests open it by.
 */
export function Section({
  name,
  title,
  children,
}: {
  name: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <AccordionItem value={name} data-section={name}>
      <AccordionTrigger headingLevel={3} data-section-trigger="">
        {title}
      </AccordionTrigger>
      {/* The inset keeps the fields' focus rings inside the clipped content. */}
      <AccordionContent className="flex flex-col gap-3 px-1 pt-1 text-foreground">
        {children}
      </AccordionContent>
    </AccordionItem>
  );
}

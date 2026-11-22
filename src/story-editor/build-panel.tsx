/**
 * DG-368 (RS-32 plan 3.5, operations contract section 3): the list half of Build mode, beside
 * the slide. One row per element in the build, in step order, each with its step number (the
 * canvas badge's), and per row:
 *
 * - drag to reorder (the grip), or Move earlier / Move later for the keyboard; the moved row
 *   becomes its own step (`movePlan`);
 * - With previous: the row enters at the same step as the row before (`withPreviousPlan`);
 * - Behaviour: appears, appears then leaves, leaves (`behaviourPlan`);
 * - Effect (when it enters) and Exit effect (when it leaves), from the design's `animations`
 *   and `exits`; Speed (the design's three), Delay (in tenths of a second, 0 to 30) and Easing
 *   (the design's), each with Default (no key written) (`timingPlan`);
 * - Remove; and for the slide, Clear builds (`clearPlan`).
 *
 * An element whose step value the three behaviours do not express (a list, a later range) is
 * listed under Custom steps with its value; picking a behaviour rewrites it. Every control hands
 * one plan to `onPlan`; the pane runs it as one operation batch, one undo step.
 */
import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import { ChevronDown, ChevronUp, GripVertical, X } from "lucide-react";
import { useId, useState, type DragEvent } from "react";
import { WithTooltip } from "../shell/with-tooltip";
import {
  behaviourPlan,
  clearPlan,
  enters,
  leaves,
  movePlan,
  removePlan,
  timingPlan,
  withPrevious,
  withPreviousPlan,
  type BuildBehaviour,
  type BuildItem,
  type BuildModel,
  type BuildPlan,
  type DesignMotion,
  type TimingKey,
} from "./build-mode";

export const BUILD_PANEL_LABELS = {
  region: "Build",
  heading: "Build",
  hint: "Click an element on the slide to add it as the next step; click it again to remove it.",
  empty: "Nothing on this slide builds yet.",
  clear: "Clear builds",
  steps: (n: number) => (n === 1 ? "1 step" : `${n} steps`),
  custom: "Custom steps",
  customValue: (value: string) => `Shown at ${value}`,
  drag: "Drag to reorder",
  earlier: "Move earlier",
  later: "Move later",
  remove: "Remove from the build",
  withPrevious: "With previous",
  behaviour: "Behaviour",
  effect: "Effect",
  exit: "Exit effect",
  speed: "Speed",
  delay: "Delay (0.1 s)",
  easing: "Easing",
  standard: "Default",
  behaviours: {
    appears: "Appears",
    "appears-then-leaves": "Appears, then leaves",
    leaves: "Leaves",
  } satisfies Record<Exclude<BuildBehaviour, "custom">, string>,
  speeds: { fast: "Fast", base: "Base", slow: "Slow" },
  easings: { standard: "Standard", enter: "Enter", exit: "Exit" } as Record<
    string,
    string
  >,
} as const;

const DEFAULT = "__default";
const BEHAVIOURS = ["appears", "appears-then-leaves", "leaves"] as const;

/** `slide-up` as a person reads it: Slide up. */
const nameOf = (name: string) =>
  name.charAt(0).toUpperCase() + name.slice(1).replace(/-/g, " ");

export interface BuildPanelProps {
  model: BuildModel;
  motion: DesignMotion;
  slideId: string;
  onPlan: (plan: BuildPlan) => void;
  /** The last refusal of a Build mode action, as worded. */
  refusal: string | null;
  /** A phone: the panel stands under the slide. */
  phone: boolean;
}

interface ChoiceProps {
  id: string;
  label: string;
  value: string | null;
  choices: readonly { value: string; label: string }[];
  onChange: (value: string | null) => void;
  slot: string;
  /** No Default entry (behaviour). */
  required?: boolean;
  placeholder?: string;
}

function Choice({
  id,
  label,
  value,
  choices,
  onChange,
  slot,
  required = false,
  placeholder,
}: ChoiceProps) {
  const known = value !== null && choices.some((c) => c.value === value);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-caption">
        {label}
      </Label>
      <Select
        value={known ? value! : required ? undefined : DEFAULT}
        onValueChange={(next) => onChange(next === DEFAULT ? null : next)}
      >
        <SelectTrigger id={id} className="h-8" data-build-setting={slot}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {required ? null : (
            <SelectItem value={DEFAULT}>
              {BUILD_PANEL_LABELS.standard}
            </SelectItem>
          )}
          {choices.map((choice) => (
            <SelectItem key={choice.value} value={choice.value}>
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function DelayField({
  id,
  value,
  onCommit,
}: {
  id: string;
  value: number | null;
  onCommit: (value: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === null ? "" : String(value));
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const trimmed = draft.trim();
    if (!trimmed) {
      if (value !== null) onCommit(null);
      return;
    }
    const n = Number(trimmed);
    if (Number.isInteger(n) && n >= 0 && n <= 30 && n !== value) onCommit(n);
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-caption">
        {BUILD_PANEL_LABELS.delay}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={0}
        max={30}
        step={1}
        className="h-8"
        data-build-setting="delay"
        value={shown}
        placeholder="0"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
    </div>
  );
}

function Settings({
  item,
  motion,
  slideId,
  onPlan,
  model,
}: {
  item: BuildItem;
  motion: DesignMotion;
  slideId: string;
  onPlan: (plan: BuildPlan) => void;
  model: BuildModel;
}) {
  const id = useId();
  const set = (key: TimingKey) => (value: string | number | null) =>
    onPlan(timingPlan(slideId, item.id, key, value));
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="col-span-2">
        <Choice
          id={`${id}-behaviour`}
          label={BUILD_PANEL_LABELS.behaviour}
          slot="behaviour"
          required
          value={item.behaviour === "custom" ? null : item.behaviour}
          placeholder={BUILD_PANEL_LABELS.customValue(item.value)}
          choices={BEHAVIOURS.map((b) => ({
            value: b,
            label: BUILD_PANEL_LABELS.behaviours[b],
          }))}
          onChange={(next) =>
            next &&
            onPlan(
              behaviourPlan(
                model,
                slideId,
                item.id,
                next as (typeof BEHAVIOURS)[number],
              ),
            )
          }
        />
      </div>
      {enters(item.behaviour) ? (
        <Choice
          id={`${id}-effect`}
          label={BUILD_PANEL_LABELS.effect}
          slot="animate"
          value={item.animate}
          choices={motion.animations.map((n) => ({
            value: n,
            label: nameOf(n),
          }))}
          onChange={set("animate")}
        />
      ) : null}
      {leaves(item.behaviour) ? (
        <Choice
          id={`${id}-exit`}
          label={BUILD_PANEL_LABELS.exit}
          slot="exit"
          value={item.exit}
          choices={motion.exits.map((n) => ({ value: n, label: nameOf(n) }))}
          onChange={set("exit")}
        />
      ) : null}
      <Choice
        id={`${id}-speed`}
        label={BUILD_PANEL_LABELS.speed}
        slot="speed"
        value={item.speed}
        choices={(["fast", "base", "slow"] as const).map((n) => ({
          value: n,
          label: `${BUILD_PANEL_LABELS.speeds[n]} (${motion.speeds[n]} ms)`,
        }))}
        onChange={set("speed")}
      />
      <Choice
        id={`${id}-easing`}
        label={BUILD_PANEL_LABELS.easing}
        slot="easing"
        value={item.easing}
        choices={motion.easings.map((n) => ({
          value: n,
          label: BUILD_PANEL_LABELS.easings[n] ?? nameOf(n),
        }))}
        onChange={set("easing")}
      />
      <DelayField
        id={`${id}-delay`}
        value={item.delay}
        onCommit={set("delay")}
      />
    </div>
  );
}

function StepBadge({ step }: { step: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-caption font-semibold tabular-nums text-primary-foreground"
    >
      {step}
    </span>
  );
}

export function BuildPanel({
  model,
  motion,
  slideId,
  onPlan,
  refusal,
  phone,
}: BuildPanelProps) {
  const id = useId();
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const steps = new Set(
    [...model.items, ...model.custom].map((item) => item.step),
  ).size;
  const count = model.items.length + model.custom.length;
  const endDrag = () => {
    setDragFrom(null);
    setDropAt(null);
  };
  const onDrop = (to: number) => (event: DragEvent) => {
    event.preventDefault();
    const from = dragFrom ?? Number(event.dataTransfer.getData("text/plain"));
    endDrag();
    if (Number.isInteger(from)) onPlan(movePlan(model, slideId, from, to));
  };
  return (
    <aside
      data-slot="story-build-panel"
      aria-label={BUILD_PANEL_LABELS.region}
      className={
        phone
          ? "flex max-h-[50%] min-h-0 w-full shrink-0 flex-col gap-3 overflow-auto border-t bg-background p-3"
          : "flex w-80 min-w-0 shrink-0 flex-col gap-3 overflow-auto border-s bg-background p-3"
      }
    >
      <div className="flex items-center gap-2">
        <h2 className="text-body font-semibold">
          {BUILD_PANEL_LABELS.heading}
        </h2>
        <span
          data-slot="story-build-count"
          className="text-meta text-muted-foreground tabular-nums"
        >
          {BUILD_PANEL_LABELS.steps(steps)}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="ms-auto"
          data-slot="story-build-clear"
          disabled={!count}
          onClick={() => onPlan(clearPlan(model, slideId))}
        >
          {BUILD_PANEL_LABELS.clear}
        </Button>
      </div>
      <p className="text-meta text-muted-foreground">
        {BUILD_PANEL_LABELS.hint}
      </p>
      {refusal ? (
        <p
          role="alert"
          data-slot="story-build-refusal"
          className="rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-meta text-destructive"
        >
          {refusal}
        </p>
      ) : null}
      {!count ? (
        <p
          data-slot="story-build-empty"
          className="text-meta text-muted-foreground"
        >
          {BUILD_PANEL_LABELS.empty}
        </p>
      ) : null}
      {model.items.length ? (
        <ol data-slot="story-build-steps" className="flex flex-col gap-2">
          {model.items.map((item, index) => {
            const joined = withPrevious(model.items, index);
            return (
              <li
                key={item.id}
                data-build-row={item.id}
                data-build-step={item.step}
                data-with-previous={joined || undefined}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  if (dropAt !== index) setDropAt(index);
                }}
                onDragLeave={() =>
                  setDropAt((at) => (at === index ? null : at))
                }
                onDrop={onDrop(index)}
                onDragEnd={endDrag}
                className={`flex flex-col gap-2 rounded-md border bg-card p-2 ${
                  dropAt === index && dragFrom !== index ? "border-primary" : ""
                } ${joined ? "ms-4" : ""}`}
              >
                <div className="flex items-center gap-1.5">
                  <WithTooltip label={BUILD_PANEL_LABELS.drag}>
                    <span
                      data-build-grip=""
                      aria-hidden="true"
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/plain", String(index));
                        event.dataTransfer.effectAllowed = "move";
                        const row = event.currentTarget.closest("li");
                        if (row) event.dataTransfer.setDragImage(row, 16, 16);
                        setDragFrom(index);
                      }}
                      onDragEnd={endDrag}
                      className="cursor-grab text-muted-foreground active:cursor-grabbing"
                    >
                      <GripVertical className="size-4" />
                    </span>
                  </WithTooltip>
                  <StepBadge step={item.step} />
                  <span className="min-w-0 flex-1 truncate text-meta">
                    {item.label}{" "}
                    <span className="text-muted-foreground">{item.kind}</span>
                  </span>
                  <WithTooltip label={BUILD_PANEL_LABELS.earlier}>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      data-build-move="earlier"
                      aria-label={`${BUILD_PANEL_LABELS.earlier}: ${item.label}`}
                      disabled={index === 0}
                      onClick={() =>
                        onPlan(movePlan(model, slideId, index, index - 1))
                      }
                    >
                      <ChevronUp aria-hidden="true" />
                    </Button>
                  </WithTooltip>
                  <WithTooltip label={BUILD_PANEL_LABELS.later}>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      data-build-move="later"
                      aria-label={`${BUILD_PANEL_LABELS.later}: ${item.label}`}
                      disabled={index === model.items.length - 1}
                      onClick={() =>
                        onPlan(movePlan(model, slideId, index, index + 1))
                      }
                    >
                      <ChevronDown aria-hidden="true" />
                    </Button>
                  </WithTooltip>
                  <WithTooltip label={BUILD_PANEL_LABELS.remove}>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      data-build-remove=""
                      aria-label={`${BUILD_PANEL_LABELS.remove}: ${item.label}`}
                      onClick={() =>
                        onPlan(removePlan(model, slideId, item.id))
                      }
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </WithTooltip>
                </div>
                {index > 0 ? (
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`${id}-with-${item.id}`}
                      data-build-with-previous=""
                      checked={joined}
                      onCheckedChange={(value) =>
                        onPlan(
                          withPreviousPlan(
                            model,
                            slideId,
                            index,
                            value === true,
                          ),
                        )
                      }
                    />
                    <Label
                      htmlFor={`${id}-with-${item.id}`}
                      className="text-meta font-normal"
                    >
                      {BUILD_PANEL_LABELS.withPrevious}
                    </Label>
                  </div>
                ) : null}
                <Settings
                  item={item}
                  motion={motion}
                  slideId={slideId}
                  onPlan={onPlan}
                  model={model}
                />
              </li>
            );
          })}
        </ol>
      ) : null}
      {model.custom.length ? (
        <section className="flex flex-col gap-2" data-slot="story-build-custom">
          <h3 className="text-meta font-semibold">
            {BUILD_PANEL_LABELS.custom}
          </h3>
          {model.custom.map((item) => (
            <div
              key={item.id}
              data-build-row={item.id}
              className="flex flex-col gap-2 rounded-md border bg-card p-2"
            >
              <div className="flex items-center gap-1.5">
                <StepBadge step={item.step} />
                <span className="min-w-0 flex-1 truncate text-meta">
                  {item.label}{" "}
                  <span className="text-muted-foreground">
                    {BUILD_PANEL_LABELS.customValue(item.value)}
                  </span>
                </span>
                <WithTooltip label={BUILD_PANEL_LABELS.remove}>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    data-build-remove=""
                    aria-label={`${BUILD_PANEL_LABELS.remove}: ${item.label}`}
                    onClick={() => onPlan(removePlan(model, slideId, item.id))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </WithTooltip>
              </div>
              <Settings
                item={item}
                motion={motion}
                slideId={slideId}
                onPlan={onPlan}
                model={model}
              />
            </div>
          ))}
        </section>
      ) : null}
    </aside>
  );
}

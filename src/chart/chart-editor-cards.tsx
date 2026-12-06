/**
 * DG-562: what the chart editor's inspector shows for a key-figure card chart, beside what it
 * shares with a drawn chart (`chart-editor-inspector.tsx`): the period and the options of the
 * form (`CardChartSections`), and for a selected card its measure, title and sentence, then
 * the settings of that measure the form reads (`CardFields`): how it is written, what it is
 * compared with, when it is on track, its limit. What a form does not read is not shown
 * (`cardSettings`).
 *
 * Every control edits through `chart-edit.mjs`, and a refused edit is written where it was
 * made. The columns a measure reads, its bands and its normal range stay in the Data tab and
 * the source; the card says so and opens the data.
 */
import { useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  FieldRow,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@elabs-ai/components-ui";
import {
  DURATION_UNITS,
  MAX_CARD_DECIMALS,
  UNIT_KINDS,
  type CardOption,
  type DurationUnit,
  type MeasureDirection,
} from "../spec/chart-card-schema.mjs";
import {
  cardRole,
  type CardBaseline,
  type CardChart,
  type CardMeasure,
  type CardOptions,
  type CardPart,
} from "../spec/chart-card-source.mjs";
import { computeCardValues } from "../spec/chart-card-values.mjs";
import type { ChartDiagnostic } from "../spec/chart-source.mjs";
import * as edits from "./chart-edit.mjs";
import {
  Choices,
  More,
  Section,
  Setting,
  TextField,
  ValueTextField,
  numberEdit,
  optionalNumberEdit,
  sameNumber,
  useDraft,
  type ApplyEdit,
  type TextValue,
} from "./chart-editor-fields";

type OptionName = Exclude<keyof CardOptions, "statusLabels">;

// ---------------------------------------------------------------- words

const UNIT_LABELS: Record<string, string> = {
  none: "No unit",
  percent: "Percent",
  "percentage-points": "Percentage points",
  currency: "Currency",
  count: "Count",
  duration: "Duration",
  other: "Other",
};
const DURATION_LABELS: Record<DurationUnit, string> = {
  seconds: "Seconds",
  minutes: "Minutes",
  hours: "Hours",
  days: "Days",
};
/** The options of the forms, in the words of the panel. */
const OPTION_WORDS: Record<
  string,
  {
    label: string;
    description?: string;
    /** The words of an option that is one of a few. */
    choices?: Record<string, string>;
  }
> = {
  atRiskDays: {
    label: "Days behind allowed",
    description:
      "Up to this many days behind the pace is at risk; more is off track.",
  },
  headline: {
    label: "Large number",
    choices: { ratio: "Hits of all", run: "Current run" },
  },
  periods: {
    label: "Points in the period",
    description: "How many points the whole period has, such as 13 weeks.",
  },
  window: {
    label: "Points for the run rate",
    description: "The latest points the run rate is taken from.",
  },
  minBand: { label: "Smallest range, in percent" },
  mergeBelow: {
    label: "Merge parts below, in percent",
    description: "Parts with a smaller share become one part.",
  },
  otherLabel: { label: "Name of the merged part" },
  top: { label: "Risers and fallers listed" },
  change: {
    label: "Change shown",
    choices: { difference: "Difference", relative: "In percent" },
  },
  scaleStep: {
    label: "Round the scale to",
    description: "The shared scale ends on a multiple of this.",
  },
  percentile: { label: "Percentile" },
  outOf: {
    label: "Units counted",
    description: "How many units the shares are counted in.",
  },
};
const optionLabel = (option: CardOption) =>
  OPTION_WORDS[option.name]?.label ?? option.name;

const words = (name: string) => name.replace(/[.-]/g, " ");
const capital = (text: string) =>
  text === "" ? text : text[0]!.toUpperCase() + text.slice(1);

/**
 * The values a text of a card chart can name. A text of the chart names a measure first
 * (`{revenue.value}`); the sentence of a card (`partId`) names its own measure's values bare
 * (`{value}`).
 */
export function cardTextValues(chart: CardChart, partId?: string): TextValue[] {
  const view = computeCardValues(chart);
  const card = view.cards.find((item) => item.id === partId);
  if (card)
    return Object.entries(card.values).map(([name, shown]) => ({
      name,
      label: capital(words(name)),
      shown,
    }));
  const measures = [...chart.measures].sort(
    (a, b) => b.id.length - a.id.length,
  );
  return Object.entries(view.values).map(([name, shown]) => {
    const measure = measures.find((item) => name.startsWith(`${item.id}.`));
    return {
      name,
      label: measure
        ? `${measure.label}: ${words(name.slice(measure.id.length + 1))}`
        : capital(words(name)),
      shown,
    };
  });
}

// ---------------------------------------------------------------- small pieces

/** Makes an edit from a control without a field of its own, and keeps why it was refused. */
function useRefusal() {
  const [message, setMessage] = useState<string | null>(null);
  const run = (refused: ChartDiagnostic[] | null) => {
    setMessage(
      refused ? (refused[0]?.message ?? "This cannot be done.") : null,
    );
    return refused;
  };
  return [message, run] as const;
}

/** Why the last edit of a section was refused. */
export function Refusal({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" data-refusal="" className="m-0 text-xs text-destructive">
      {message}
    </p>
  ) : null;
}

const Hint = ({ children }: { children: ReactNode }) => (
  <p className="m-0 text-xs text-muted-foreground">{children}</p>
);

function PickOne({
  label,
  value,
  options,
  onChange,
  description,
  name,
}: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => ChartDiagnostic[] | null;
  description?: string;
  /** For a test to find the list. */
  name: string;
}) {
  const [message, run] = useRefusal();
  return (
    <FieldRow
      label={label}
      description={description}
      error={message ?? undefined}
      className="min-w-0"
    >
      <Select value={value} onValueChange={(next) => run(onChange(next))}>
        <SelectTrigger data-pick={name}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FieldRow>
  );
}

const text = (value: number | null | undefined) =>
  value === null || value === undefined ? "" : String(value);

// ---------------------------------------------------------------- the chart: period, options

/** Where in the period the chart stands: both numbers are given, or neither. */
function PeriodPosition({
  chart,
  apply,
}: {
  chart: CardChart;
  apply: ApplyEdit;
}) {
  const { day, days } = chart.period;
  const [typed, setTyped] = useState({ day: text(day), days: text(days) });
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState({ day, days });
  if (seen.day !== day || seen.days !== days) {
    // Undo, or an edit of the source: the fields show the chart again.
    setSeen({ day, days });
    if (
      !sameNumber(text(day), typed.day) ||
      !sameNumber(text(days), typed.days)
    ) {
      setTyped({ day: text(day), days: text(days) });
      setError(null);
    }
  }
  const change = (next: { day: string; days: string }) => {
    setTyped(next);
    const empty = next.day.trim() === "" && next.days.trim() === "";
    const numbers = { day: Number(next.day), days: Number(next.days) };
    if (!empty && (next.day.trim() === "" || next.days.trim() === "")) {
      setError("Type both numbers, such as day 62 of 92, or leave both empty.");
      return;
    }
    const refused = apply(
      (now) =>
        edits.setPeriod(now, empty ? { day: null, days: null } : numbers),
      "period.position",
    );
    setError(refused ? (refused[0]?.message ?? "This cannot be set.") : null);
    if (!refused) setSeen(empty ? { day: null, days: null } : numbers);
  };
  return (
    <FieldRow
      label="Day of the period"
      description="How far the period has run, such as day 62 of 92."
      error={error ?? undefined}
      className="min-w-0"
    >
      <div className="flex items-center gap-2">
        <Input
          type="number"
          aria-label="Day"
          data-period="day"
          value={typed.day}
          onChange={(event) =>
            change({ ...typed, day: event.currentTarget.value })
          }
        />
        <span className="text-sm text-muted-foreground">of</span>
        <Input
          type="number"
          aria-label="Days in the period"
          data-period="days"
          value={typed.days}
          onChange={(event) =>
            change({ ...typed, days: event.currentTarget.value })
          }
        />
      </div>
    </FieldRow>
  );
}

function OptionField({
  chart,
  option,
  apply,
}: {
  chart: CardChart;
  option: CardOption;
  apply: ApplyEdit;
}) {
  const name = option.name as OptionName;
  const label = optionLabel(option);
  const wording = OPTION_WORDS[option.name];
  const value = chart.options[name] as string | number | null | undefined;
  const set = (next: string | number | null) =>
    apply(
      (now) => edits.setCardOption(now, name, next),
      `option.${option.name}`,
    );
  if (Array.isArray(option.type)) {
    const choices = (option.type as readonly string[]).map((item) => ({
      value: item,
      label: wording?.choices?.[item] ?? item,
    }));
    return (
      <Choices
        label={label}
        value={value === null || value === undefined ? "auto" : String(value)}
        options={
          option.default === null
            ? [{ value: "auto", label: "Automatic" }, ...choices]
            : choices
        }
        onChange={(next) => set(next === "auto" ? null : next)}
      />
    );
  }
  if (option.type === "text")
    return (
      <TextField
        label={label}
        value={typeof value === "string" ? value : ""}
        placeholder="Other"
        description={wording?.description}
        commit={(next) => set(next)}
      />
    );
  return (
    <TextField
      label={label}
      value={text(typeof value === "number" ? value : null)}
      numeric
      description={wording?.description}
      commit={
        option.default === null ? optionalNumberEdit(set) : numberEdit(set)
      }
    />
  );
}

/** The settings of a card chart as a whole: its period and the options of its form. */
export function CardChartSections({
  chart,
  apply,
}: {
  chart: CardChart;
  apply: ApplyEdit;
}) {
  const settings = edits.cardSettings(chart.form);
  return (
    <>
      <Section
        title="Period"
        names={["Period", "Period name", "As of", "Day of the period"]}
      >
        <Setting name="Period name">
          <TextField
            label="Period name"
            value={chart.period.label}
            description="Such as Q3 or Last 30 days. The cards show it."
            commit={(label) =>
              apply((now) => edits.setPeriod(now, { label }), "period.label")
            }
          />
        </Setting>
        <Setting name="As of">
          <TextField
            label="As of"
            value={chart.period.asOf ?? ""}
            placeholder="2026-08-31"
            description="The day the numbers are from, or a day and a time: 2026-08-31T09:40."
            commit={(asOf) =>
              apply((now) => edits.setPeriod(now, { asOf }), "period.asOf")
            }
          />
        </Setting>
        <Setting name="Day of the period">
          <PeriodPosition chart={chart} apply={apply} />
        </Setting>
      </Section>
      {settings.options.length > 0 ? (
        <Section
          title="How it is counted"
          names={["How it is counted", ...settings.options.map(optionLabel)]}
        >
          {settings.options.map((option) => (
            <Setting key={option.name} name={optionLabel(option)}>
              <OptionField chart={chart} option={option} apply={apply} />
            </Setting>
          ))}
        </Section>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- one card: its measure

function BaselineRow({
  measure,
  baseline,
  isTarget,
  apply,
}: {
  measure: CardMeasure;
  baseline: CardBaseline;
  isTarget: boolean;
  apply: ApplyEdit;
}) {
  const key = `measure.${measure.id}.baseline.${baseline.id}`;
  const name = useDraft(baseline.label, (label) =>
    apply(
      (now) => edits.setBaseline(now, measure.id, baseline.id, { label }),
      `${key}.label`,
    ),
  );
  const value = useDraft(
    text(baseline.value),
    numberEdit((next) =>
      apply(
        (now) =>
          edits.setBaseline(now, measure.id, baseline.id, { value: next }),
        `${key}.value`,
      ),
    ),
    sameNumber,
  );
  const [refusal, run] = useRefusal();
  const called = baseline.label || "this baseline";
  return (
    <div data-baseline={baseline.id} className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Input
          aria-label={`Name of ${called}`}
          value={name.draft}
          className="min-w-0 flex-1"
          onChange={(event) => name.change(event.currentTarget.value)}
        />
        {baseline.series === null ? (
          <Input
            type="number"
            aria-label={`Value of ${called}`}
            value={value.draft}
            className="w-28 shrink-0"
            onChange={(event) => value.change(event.currentTarget.value)}
          />
        ) : null}
        <IconButton
          label={`Remove ${called}`}
          icon={<Trash2 aria-hidden="true" />}
          variant="ghost"
          size="icon-sm"
          data-remove-baseline=""
          onClick={() =>
            run(
              apply((now) =>
                edits.removeBaseline(now, measure.id, baseline.id),
              ),
            )
          }
        />
      </div>
      {isTarget ? <Hint>The target this card reads.</Hint> : null}
      {baseline.series !== null ? (
        <Hint>Its values are a column of the data.</Hint>
      ) : null}
      <Refusal message={name.error ?? value.error ?? refusal} />
    </div>
  );
}

function MeasureSections({
  chart,
  measure,
  apply,
}: {
  chart: CardChart;
  measure: CardMeasure;
  apply: ApplyEdit;
}) {
  const settings = edits.cardSettings(chart.form);
  const view = computeCardValues(chart).measures[measure.id];
  const key = `measure.${measure.id}`;
  const set = (patch: edits.MeasurePatch, field: string) =>
    apply((now) => edits.setMeasure(now, measure.id, patch), `${key}.${field}`);
  const unitKind =
    measure.unit === null
      ? "none"
      : (UNIT_KINDS as readonly string[]).includes(measure.unit)
        ? measure.unit
        : "other";
  const setUnitKind = (kind: string) => {
    if (kind === "none") return set({ unit: null }, "unit");
    if (kind === "currency")
      return set({ unit: kind, currency: measure.currency ?? "EUR" }, "unit");
    if (kind === "duration")
      return set(
        { unit: kind, duration: measure.duration ?? "minutes" },
        "unit",
      );
    if (kind === "other") return set({ unit: measure.noun ?? "units" }, "unit");
    return set({ unit: kind }, "unit");
  };
  const target = settings.target
    ? cardRole(chart.form, { ...chart.options }, measure, "target")
    : null;
  const [baselineRefusal, runBaseline] = useRefusal();
  const [statusRefusal, runStatus] = useRefusal();
  const [limitRefusal, runLimit] = useRefusal();
  const lower = measure.direction === "lower-better";
  const thresholds = measure.thresholds;
  return (
    <>
      <Section
        title="Measure"
        names={[
          "Measure",
          "Name",
          "Unit",
          "Currency code",
          "Counted in",
          "Written after the number",
          "Decimals",
          "Better when",
          "Value",
          "What is counted",
        ]}
      >
        <Setting name="Name">
          <TextField
            label="Name"
            value={measure.label}
            commit={(label) => set({ label }, "label")}
          />
        </Setting>
        {settings.value ? (
          <Setting name="Value">
            <TextField
              label="Value"
              value={text(measure.value)}
              numeric
              placeholder={view?.value == null ? undefined : String(view.value)}
              description="Leave empty to read it from the data."
              commit={optionalNumberEdit((value) => set({ value }, "value"))}
            />
          </Setting>
        ) : null}
        <Setting name="Unit">
          <PickOne
            label="Unit"
            name="unit"
            value={unitKind}
            options={["none", ...UNIT_KINDS, "other"].map((value) => ({
              value,
              label: UNIT_LABELS[value] ?? value,
            }))}
            onChange={setUnitKind}
          />
        </Setting>
        {unitKind === "currency" ? (
          <Setting name="Currency code">
            <TextField
              label="Currency code"
              value={measure.currency ?? ""}
              description="Three letters, such as EUR or USD."
              commit={(code) =>
                set({ currency: code.trim().toUpperCase() }, "currency")
              }
            />
          </Setting>
        ) : null}
        {unitKind === "duration" ? (
          <Setting name="Counted in">
            <PickOne
              label="Counted in"
              name="duration"
              value={measure.duration ?? "minutes"}
              options={(Object.keys(DURATION_UNITS) as DurationUnit[]).map(
                (value) => ({ value, label: DURATION_LABELS[value] }),
              )}
              onChange={(duration) =>
                set({ duration: duration as DurationUnit }, "duration")
              }
            />
          </Setting>
        ) : null}
        {unitKind === "other" ? (
          <Setting name="Written after the number">
            <TextField
              label="Written after the number"
              value={measure.unit ?? ""}
              commit={(unit) =>
                unit.trim() === ""
                  ? [
                      {
                        code: "bad-unit",
                        severity: "error",
                        path: "",
                        message: "Type the unit, or choose No unit above.",
                      },
                    ]
                  : set({ unit }, "unit")
              }
            />
          </Setting>
        ) : null}
        <Setting name="Better when">
          <Choices<MeasureDirection>
            label="Better when"
            value={measure.direction}
            options={[
              { value: "higher-better", label: "Higher" },
              { value: "lower-better", label: "Lower" },
            ]}
            onChange={(direction) => set({ direction }, "direction")}
          />
        </Setting>
        <More>
          <Setting name="Decimals">
            <PickOne
              label="Decimals"
              name="decimals"
              value={
                measure.decimals === null ? "auto" : String(measure.decimals)
              }
              options={[
                { value: "auto", label: "Automatic" },
                ...Array.from(
                  { length: MAX_CARD_DECIMALS + 1 },
                  (_, count) => ({
                    value: String(count),
                    label: String(count),
                  }),
                ),
              ]}
              onChange={(decimals) =>
                set(
                  { decimals: decimals === "auto" ? null : Number(decimals) },
                  "decimals",
                )
              }
            />
          </Setting>
          <Setting name="What is counted">
            <TextField
              label="What is counted"
              value={measure.noun ?? ""}
              description="In the plural, such as weeks, depots or deliveries."
              commit={(noun) => set({ noun }, "noun")}
            />
          </Setting>
        </More>
      </Section>

      <Section
        title="Compared with"
        names={[
          "Compared with",
          "Target",
          "Baseline",
          ...measure.baselines.map((baseline) => baseline.label),
        ]}
        end={
          settings.baselines === "values" ? (
            <IconButton
              label={
                settings.target && !target ? "Add a target" : "Add a baseline"
              }
              icon={<Plus aria-hidden="true" />}
              variant="ghost"
              size="icon-sm"
              data-add="baseline"
              onClick={() =>
                runBaseline(apply((now) => edits.addBaseline(now, measure.id)))
              }
            />
          ) : undefined
        }
      >
        {measure.baselines.map((baseline) => (
          <Setting key={baseline.id} name={baseline.label || "Baseline"}>
            <BaselineRow
              measure={measure}
              baseline={baseline}
              isTarget={target?.id === baseline.id}
              apply={apply}
            />
          </Setting>
        ))}
        {measure.baselines.length === 0 ? (
          <Hint>
            {settings.baselines === "columns"
              ? "Nothing yet. This form compares with a column of the data."
              : settings.target
                ? "No target yet. Add one with the plus."
                : "Nothing yet. Add a baseline with the plus."}
          </Hint>
        ) : null}
        <Refusal message={baselineRefusal} />
      </Section>

      {settings.thresholds !== "none" ? (
        <Section
          title="Status"
          names={["Status", "On track from", "At risk from"]}
          end={
            thresholds ? (
              <IconButton
                label="Remove the status"
                icon={<Trash2 aria-hidden="true" />}
                variant="ghost"
                size="icon-sm"
                data-remove-status=""
                onClick={() =>
                  runStatus(
                    apply((now) => edits.setThresholds(now, measure.id, null)),
                  )
                }
              />
            ) : undefined
          }
        >
          <Setting name="On track from">
            <TextField
              label="On track from"
              value={text(thresholds?.onTrack)}
              numeric
              description={
                thresholds
                  ? lower
                    ? "At this value or lower the card reads on track."
                    : "At this value or higher the card reads on track."
                  : "Type a value to give the card a status."
              }
              commit={numberEdit((onTrack) =>
                apply(
                  (now) => edits.setThresholds(now, measure.id, { onTrack }),
                  `${key}.onTrack`,
                ),
              )}
            />
          </Setting>
          {settings.thresholds === "both" && thresholds ? (
            <Setting name="At risk from">
              <TextField
                label="At risk from"
                value={text(thresholds.atRisk)}
                numeric
                description="Between the two the card reads at risk; beyond, off track. Empty: no at-risk step."
                commit={optionalNumberEdit((atRisk) =>
                  apply(
                    (now) => edits.setThresholds(now, measure.id, { atRisk }),
                    `${key}.atRisk`,
                  ),
                )}
              />
            </Setting>
          ) : null}
          <Refusal message={statusRefusal} />
        </Section>
      ) : null}

      {settings.limit ? (
        <Section
          title="Limit"
          names={["Limit", "Limit value", "Limit name"]}
          end={
            measure.limit ? (
              <IconButton
                label="Remove the limit"
                icon={<Trash2 aria-hidden="true" />}
                variant="ghost"
                size="icon-sm"
                data-remove-limit=""
                onClick={() =>
                  runLimit(
                    apply((now) => edits.setLimit(now, measure.id, null)),
                  )
                }
              />
            ) : undefined
          }
        >
          <Setting name="Limit value">
            <TextField
              label="Limit value"
              value={text(measure.limit?.value)}
              numeric
              description="The card counts what lies beyond it."
              commit={numberEdit((value) =>
                apply(
                  (now) => edits.setLimit(now, measure.id, { value }),
                  `${key}.limit.value`,
                ),
              )}
            />
          </Setting>
          {measure.limit ? (
            <Setting name="Limit name">
              <TextField
                label="Limit name"
                value={measure.limit.label ?? ""}
                description="How the card calls it, such as the 48 h promise."
                commit={(label) =>
                  apply(
                    (now) => edits.setLimit(now, measure.id, { label }),
                    `${key}.limit.label`,
                  )
                }
              />
            </Setting>
          ) : null}
          <Refusal message={limitRefusal} />
        </Section>
      ) : null}

      <Setting name="Data">
        <div data-card-data="">
          <Hint>
            The columns this card reads, its bands and its normal range are
            edited in the Data tab above or in Source.
          </Hint>
        </div>
      </Setting>
    </>
  );
}

/** A selected card: which measure it shows, its title and sentence, then the measure. */
export function CardFields({
  chart,
  part,
  apply,
}: {
  chart: CardChart;
  part: CardPart;
  apply: ApplyEdit;
}) {
  const set = (patch: edits.PartPatch, field: string) =>
    apply(
      (now) => edits.setPart(now, part.id, patch),
      `part.${part.id}.${field}`,
    );
  const measure = chart.measures.find((item) => item.id === part.measure);
  const card = computeCardValues(chart).cards.find(
    (item) => item.id === part.id,
  );
  return (
    <>
      <Setting name="Shows">
        <PickOne
          label="Shows"
          name="measure"
          value={part.measure}
          options={chart.measures.map((item) => ({
            value: item.id,
            label: item.label,
          }))}
          onChange={(next) => set({ measure: next }, "measure")}
        />
      </Setting>
      <Setting name="Title">
        <TextField
          label="Title"
          value={part.title}
          placeholder={measure?.label}
          description="Empty: the name of the measure."
          commit={(title) => set({ title }, "title")}
        />
      </Setting>
      <Setting name="Sentence">
        <ValueTextField
          values={cardTextValues(chart, part.id)}
          label="Sentence"
          value={part.sentence}
          placeholder={card?.sentence}
          commit={(sentence) => set({ sentence }, "sentence")}
        />
      </Setting>
      {measure ? (
        <MeasureSections
          key={measure.id}
          chart={chart}
          measure={measure}
          apply={apply}
        />
      ) : null}
    </>
  );
}

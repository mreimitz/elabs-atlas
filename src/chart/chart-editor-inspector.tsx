/**
 * DG-555: the inspector of the chart editor (`chart-editor.tsx`). It follows the selection:
 * nothing selected shows the chart's settings (form, parts, panels, what is on the chart, the
 * texts); a selected text shows its field; a reference line its value, label and shade; a panel
 * the emphasis; a part its value or text, its width and its place; a step of the walkthrough
 * what the step shows.
 *
 * Every control edits through `chart-edit.mjs`: the edit either gives a chart the format
 * accepts or is refused, and a refused edit is written under the field it came from. Rarely
 * used options sit behind a "More" disclosure per section, and the search field at the top
 * keeps only the settings whose name matches.
 */
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  Braces,
  ChevronRight,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FieldRow,
  IconButton,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import {
  CHART_FORMS,
  CHART_PLACEHOLDERS,
  EMPHASIS_RULES,
  FIGURE_VALUES,
  placeholdersIn,
  type EmphasisRule,
  type FigureValue,
} from "../spec/chart-schema.mjs";
import type {
  Chart,
  ChartDiagnostic,
  ChartEmphasis,
  ChartMark,
  ChartPart,
} from "../spec/chart-source.mjs";
import {
  chartSeries,
  computeChartValues,
  fillChartText,
} from "../spec/chart-values.mjs";
import * as edits from "./chart-edit.mjs";
import type { ChartEditResult, PartWidth, TextSlot } from "./chart-edit.mjs";
import type { ChartSheetSelection } from "./chart-sheet-shared";

/** Makes one edit; the diagnostics when it was refused, null when it was made. */
export type ApplyEdit = (
  edit: (chart: Chart) => ChartEditResult,
  /** Edits with the same key, one after the other, are one step of undo. */
  key?: string,
) => ChartDiagnostic[] | null;

export interface ChartInspectorProps {
  chart: Chart;
  selection: ChartSheetSelection | null;
  /** The step of the walkthrough the sheet shows; null for the chart as authored. */
  stepId: string | null;
  apply: ApplyEdit;
  onSelect: (selection: ChartSheetSelection | null) => void;
}

// ---------------------------------------------------------------- words

const FORM_LABELS = new Map(CHART_FORMS.map((form) => [form.id, form.label]));
export const formLabel = (id: string) => FORM_LABELS.get(id) ?? id;

const FIGURE_LABELS: Record<FigureValue, string> = {
  "below-count": "Count below the reference line",
  "lowest-last": "Lowest last value",
  "highest-last": "Highest last value",
  "average-last": "Average at the last point",
  "largest-gain": "Largest gain",
};
const RULE_LABELS: Record<EmphasisRule, string> = {
  "furthest-below-reference": "Furthest below the reference line",
  "highest-last": "Highest last value",
  "largest-change": "Largest change",
};
const PLACEHOLDER_LABELS: Record<string, string> = {
  "series.count": "Number of series",
  "reference.value": "Reference line, value",
  "reference.label": "Reference line, label",
  "below.count": "Count below the reference line",
  "lowest.name": "Lowest last value, name",
  "lowest.value": "Lowest last value",
  "highest.name": "Highest last value, name",
  "highest.value": "Highest last value",
  "average.last": "Average at the last point",
  "gain.name": "Largest gain, name",
  "gain.value": "Largest gain",
  "emphasis.name": "Emphasised series, name",
};
const WIDTH_LABELS: Record<PartWidth, string> = {
  quarter: "Quarter",
  third: "Third",
  half: "Half",
  "two-thirds": "Two thirds",
  full: "Full",
};
const PART_LABELS = {
  figure: "Key figure",
  card: "Key-figure card",
  chart: "Chart",
  text: "Short text",
} as const;
const MARK_LABELS = {
  "reference-line": "Reference line",
  range: "Shaded range",
  note: "Note at a point",
} as const;
const SLOT_LABELS: Record<TextSlot, string> = {
  headline: "Headline",
  subheader: "Subheader",
  source: "Source line",
};

/** What a mark is, in a list: its label, value or text. */
function markSummary(mark: ChartMark, unit: string | null): string {
  if (mark.kind === "reference-line")
    return [mark.label, mark.value, unit]
      .filter((item) => item !== "" && item !== null)
      .join(" ");
  if (mark.kind === "range") return mark.label || `${mark.from} to ${mark.to}`;
  return mark.text;
}

/** The title of the inspector for a selection. */
export function inspectorTitle(
  chart: Chart,
  selection: ChartSheetSelection | null,
  stepId: string | null,
): string {
  if (!selection) {
    const step = chart.steps.find((item) => item.id === stepId);
    return step
      ? `Step · ${step.title || "Untitled"}`
      : `Chart · ${formLabel(chart.form)}`;
  }
  if (selection.kind === "headline" || selection.kind === "subheader")
    return "Headline and subheader";
  if (selection.kind === "source") return "Source line";
  if (selection.kind === "panel") return `${selection.id ?? ""} · Panel`;
  if (selection.kind === "mark") {
    const mark = chart.marks.find((item) => item.id === selection.id);
    return mark ? MARK_LABELS[mark.kind] : "Mark";
  }
  const part = chart.parts.find((item) => item.id === selection.id);
  return part ? `${PART_LABELS[part.kind]} · Part` : "Part";
}

// ---------------------------------------------------------------- search and layout

/** The search text, lower case; a setting is shown when its name holds it. */
const SearchContext = createContext("");
const matches = (query: string, ...names: string[]) =>
  query === "" || names.some((name) => name.toLowerCase().includes(query));

/** One setting, found by its name. */
function Setting({ name, children }: { name: string; children: ReactNode }) {
  const query = useContext(SearchContext);
  if (!matches(query, name)) return null;
  return <div data-setting={name}>{children}</div>;
}

/** A group of settings under a quiet heading; gone when the search leaves none of them. */
function Section({
  title,
  names,
  end,
  children,
}: {
  title: string;
  /** The names of the settings in it, for the search. */
  names: readonly string[];
  /** A small control at the end of the heading row (the add menu). */
  end?: ReactNode;
  children: ReactNode;
}) {
  const query = useContext(SearchContext);
  if (!matches(query, ...names)) return null;
  return (
    <section data-section={title} className="flex flex-col gap-3">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 className="m-0 text-xs font-semibold text-muted-foreground">
          {title}
        </h3>
        {end}
      </div>
      {children}
    </section>
  );
}

/** Rarely used options of a section; open while a search is on. */
function More({ children }: { children: ReactNode }) {
  const query = useContext(SearchContext);
  const [open, setOpen] = useState(false);
  const shown = open || query !== "";
  return (
    <Collapsible open={shown} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          data-more=""
          className="-ms-2 self-start text-muted-foreground"
        >
          <ChevronRight
            aria-hidden="true"
            className={`size-3.5 ${shown ? "rotate-90" : ""}`}
          />
          More
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-3 pt-2">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One choice of a few, as a segmented control. */
function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
      <ToggleGroup
        type="single"
        variant="segmented"
        size="sm"
        value={value}
        aria-labelledby={id}
        className="flex-wrap self-start"
      >
        {options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            data-value={option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

function SwitchRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
}

/** A row of a list that selects a thing: what it is, and what it holds. */
function ListRow({
  kind,
  detail,
  row,
  onClick,
}: {
  kind: string;
  detail: string;
  /** The thing's ID, for a test to find the row. */
  row: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-mx-2 h-auto min-h-8 w-[calc(100%+1rem)] justify-between gap-3 px-2 py-1.5 text-start font-normal"
      data-row={row}
      onClick={onClick}
    >
      <span className="shrink-0">{kind}</span>
      <span className="min-w-0 truncate text-muted-foreground">{detail}</span>
    </Button>
  );
}

/**
 * A text field that keeps what is typed while the edit it makes is refused, and says why. It
 * takes the chart's value again when that changes from outside (undo, a drag on the sheet).
 */
function useDraft(
  value: string,
  commit: (text: string) => ChartDiagnostic[] | null,
) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const sent = useRef(value);
  useEffect(() => {
    if (value === sent.current) return;
    sent.current = value;
    setDraft(value);
    setError(null);
  }, [value]);
  const change = (text: string) => {
    setDraft(text);
    const refused = commit(text);
    if (refused) setError(refused[0]?.message ?? "This cannot be set.");
    else {
      sent.current = text;
      setError(null);
    }
  };
  return { draft, error, change };
}

function TextField({
  label,
  value,
  commit,
  description,
  multiline = false,
  numeric = false,
}: {
  label: string;
  value: string;
  commit: (text: string) => ChartDiagnostic[] | null;
  description?: string;
  multiline?: boolean;
  numeric?: boolean;
}) {
  const { draft, error, change } = useDraft(value, commit);
  return (
    <FieldRow
      label={label}
      description={description}
      error={error ?? undefined}
      className="min-w-0"
    >
      {multiline ? (
        <Textarea
          rows={4}
          value={draft}
          onChange={(event) => change(event.currentTarget.value)}
        />
      ) : (
        <Input
          type={numeric ? "number" : "text"}
          value={draft}
          onChange={(event) => change(event.currentTarget.value)}
        />
      )}
    </FieldRow>
  );
}

/** A number typed as text: refused in words when it is none. */
const numberEdit =
  (edit: (value: number) => ChartDiagnostic[] | null) => (text: string) => {
    const value = Number(text);
    const refused: ChartDiagnostic[] = [
      {
        code: "bad-cell",
        severity: "error",
        path: "",
        message: "Type a number.",
      },
    ];
    return text.trim() === "" || !Number.isFinite(value)
      ? refused
      : edit(value);
  };

// ---------------------------------------------------------------- texts

/** A text with value placeholders: typing "/" offers the values the chart computes. */
function ValueTextField({
  chart,
  label,
  value,
  commit,
}: {
  chart: Chart;
  label: string;
  value: string;
  commit: (text: string) => ChartDiagnostic[] | null;
}) {
  const { draft, error, change } = useDraft(value, commit);
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const caret = useRef<number | null>(null);
  const values = computeChartValues(chart);
  const shown = (name: string) => {
    const filled = fillChartText(`{${name}}`, values);
    return filled.unresolved.length > 0 ? "no value now" : filled.text;
  };
  const insert = (name: string) => {
    const at = caret.current ?? draft.length;
    const token = `{${name}}`;
    change(`${draft.slice(0, at)}${token}${draft.slice(at)}`);
    caret.current = at + token.length;
    // The menu gives the focus back to its trigger; the caret goes after what was inserted.
    window.setTimeout(() => {
      field.current?.focus();
      field.current?.setSelectionRange(at + token.length, at + token.length);
    }, 0);
  };
  const used = [...new Set(placeholdersIn(draft))];
  return (
    <div className="flex flex-col gap-2">
      <FieldRow
        label={label}
        description="Type / in the text to insert a value from the data."
        error={error ?? undefined}
        className="min-w-0"
      >
        <Textarea
          ref={field}
          rows={3}
          value={draft}
          onChange={(event) => change(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "/" || event.metaKey || event.ctrlKey) return;
            event.preventDefault();
            caret.current = event.currentTarget.selectionStart;
            setOpen(true);
          }}
          onBlur={(event) => {
            caret.current = event.currentTarget.selectionStart;
          }}
        />
      </FieldRow>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Insert a value"
            className="self-start"
            data-insert-value=""
          >
            <Braces aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="max-h-72 overflow-y-auto"
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          {CHART_PLACEHOLDERS.map((name) => (
            <DropdownMenuItem
              key={name}
              data-placeholder={name}
              onSelect={() => insert(name)}
              className="justify-between gap-4"
            >
              <span>{PLACEHOLDER_LABELS[name] ?? name}</span>
              <span className="text-muted-foreground tabular-nums">
                {shown(name)}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {used.length > 0 ? (
        <dl data-values-used="" className="m-0 flex flex-col gap-1 text-xs">
          <dt className="font-semibold text-muted-foreground">Values used</dt>
          {used.map((name) => (
            <dd key={name} className="m-0 flex justify-between gap-3">
              <span>{PLACEHOLDER_LABELS[name] ?? name}</span>
              <span className="text-muted-foreground tabular-nums">
                {shown(name)}
              </span>
            </dd>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function TextsInspector({
  chart,
  slots,
  apply,
}: Pick<ChartInspectorProps, "chart" | "apply"> & { slots: TextSlot[] }) {
  return (
    <>
      {slots.map((slot) => {
        const commit = (text: string) =>
          apply((now) => edits.setTextSlot(now, slot, text), `text.${slot}`);
        return (
          <Setting key={slot} name={SLOT_LABELS[slot]}>
            {slot === "source" ? (
              <TextField
                label={SLOT_LABELS[slot]}
                value={chart.text[slot].text}
                multiline
                commit={commit}
              />
            ) : (
              <ValueTextField
                chart={chart}
                label={SLOT_LABELS[slot]}
                value={chart.text[slot].text}
                commit={commit}
              />
            )}
          </Setting>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- emphasis

type EmphasisChoice = "rule" | "pick" | "off";

function EmphasisFields({
  chart,
  emphasis,
  onChange,
  pickLabel = "One series",
  pick,
}: {
  chart: Chart;
  emphasis: ChartEmphasis;
  onChange: (emphasis: Partial<ChartEmphasis>) => void;
  pickLabel?: string;
  /** The series "pick" names; absent, a list offers every series. */
  pick?: string;
}) {
  const series = chartSeries(chart);
  const hasLine = chart.marks.some((mark) => mark.kind === "reference-line");
  const rules = EMPHASIS_RULES.filter(
    (rule) => hasLine || rule !== "furthest-below-reference",
  );
  const now = computeChartValues(chart).emphasis;
  return (
    <>
      <Setting name="Emphasis">
        <Choices<EmphasisChoice>
          label="Emphasis"
          value={emphasis.mode}
          options={[
            { value: "rule", label: "By rule" },
            { value: "pick", label: pickLabel },
            { value: "off", label: "Off" },
          ]}
          onChange={(mode) =>
            onChange(
              mode === "rule"
                ? { mode, rule: emphasis.rule ?? rules[0] ?? "highest-last" }
                : mode === "pick"
                  ? {
                      mode,
                      pick: pick ?? emphasis.pick ?? series[0]?.key ?? "",
                    }
                  : { mode },
            )
          }
        />
      </Setting>
      {emphasis.mode === "rule" ? (
        <Setting name="Rule">
          <FieldRow
            label="Rule"
            description={
              now?.name
                ? `Now ${now.name}. It moves when the data or the line moves.`
                : undefined
            }
          >
            <Select
              value={emphasis.rule ?? undefined}
              onValueChange={(rule) =>
                onChange({ mode: "rule", rule: rule as EmphasisRule })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {rules.map((rule) => (
                  <SelectItem key={rule} value={rule}>
                    {RULE_LABELS[rule]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
      ) : null}
      {emphasis.mode === "pick" && pick === undefined ? (
        <Setting name="Series">
          <FieldRow
            label="Series"
            description="It stays in colour, whatever the data says."
          >
            <Select
              value={emphasis.pick ?? undefined}
              onValueChange={(key) => onChange({ mode: "pick", pick: key })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {series.map((item) => (
                  <SelectItem key={item.key} value={item.key}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- one selected thing

/** The row of a selected thing's own actions: move, and remove at the end. */
function ActionRow({
  onRemove,
  children,
}: {
  onRemove?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1 border-t pt-3">
      {children}
      {onRemove ? (
        <IconButton
          label="Remove"
          icon={<Trash2 aria-hidden="true" />}
          variant="ghost"
          size="icon-sm"
          className="ms-auto"
          data-remove=""
          onClick={onRemove}
        />
      ) : null}
    </div>
  );
}

function MarkInspector({
  chart,
  mark,
  apply,
  onSelect,
}: Pick<ChartInspectorProps, "chart" | "apply" | "onSelect"> & {
  mark: ChartMark;
}) {
  const set = (patch: edits.MarkPatch, field: string) =>
    apply(
      (now) => edits.setMark(now, mark.id, patch),
      `mark.${mark.id}.${field}`,
    );
  const unit = computeChartValues(chart).unit;
  return (
    <>
      {mark.kind === "note" ? (
        <Setting name="Text">
          <TextField
            label="Text"
            value={mark.text}
            multiline
            commit={(text) => set({ text }, "text")}
          />
        </Setting>
      ) : (
        <Setting name="Label">
          <TextField
            label="Label"
            value={mark.label}
            commit={(label) => set({ label }, "label")}
          />
        </Setting>
      )}
      {mark.kind === "reference-line" ? (
        <>
          <Setting name="Value">
            <TextField
              label={unit ? `Value, in ${unit}` : "Value"}
              value={String(mark.value)}
              numeric
              description="Or drag the line on the chart."
              commit={numberEdit((value) => set({ value }, "value"))}
            />
          </Setting>
          <Setting name="Shade">
            <Choices
              label="Shade"
              value={mark.shade}
              options={[
                { value: "off", label: "Off" },
                { value: "below", label: "Below" },
                { value: "above", label: "Above" },
              ]}
              onChange={(shade) => set({ shade }, "shade")}
            />
          </Setting>
        </>
      ) : null}
      {mark.kind === "range" && mark.axis === "y" ? (
        <>
          <Setting name="From">
            <TextField
              label="From"
              value={String(mark.from)}
              numeric
              commit={numberEdit((from) => set({ from }, "from"))}
            />
          </Setting>
          <Setting name="To">
            <TextField
              label="To"
              value={String(mark.to)}
              numeric
              commit={numberEdit((to) => set({ to }, "to"))}
            />
          </Setting>
        </>
      ) : null}
      <ActionRow
        onRemove={() => {
          if (!apply((now) => edits.removeMark(now, mark.id))) onSelect(null);
        }}
      />
    </>
  );
}

function PartInspector({
  chart,
  part,
  apply,
  onSelect,
}: Pick<ChartInspectorProps, "chart" | "apply" | "onSelect"> & {
  part: ChartPart;
}) {
  const set = (patch: edits.PartPatch, field: string) =>
    apply(
      (now) => edits.setPart(now, part.id, patch),
      `part.${part.id}.${field}`,
    );
  const index = chart.parts.findIndex((item) => item.id === part.id);
  return (
    <>
      {part.kind === "figure" ? (
        <Setting name="Value">
          <FieldRow label="Value">
            <Select
              value={part.value}
              onValueChange={(value) =>
                set({ value: value as FigureValue }, "value")
              }
            >
              <SelectTrigger data-figure-value="">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FIGURE_VALUES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {FIGURE_LABELS[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
      ) : null}
      {part.kind === "text" ? (
        <Setting name="Text">
          <ValueTextField
            chart={chart}
            label="Text"
            value={part.text}
            commit={(text) => set({ text }, "text")}
          />
        </Setting>
      ) : null}
      <Setting name="Width on a wide page">
        <Choices<PartWidth>
          label="Width on a wide page"
          value={part.width}
          options={edits
            .partWidths(part.kind)
            .map((value) => ({ value, label: WIDTH_LABELS[value] }))}
          onChange={(width) => set({ width }, "width")}
        />
      </Setting>
      {part.kind !== "chart" ? (
        <Setting name="On a phone">
          <Choices
            label="On a phone"
            value={part.phone}
            options={[
              { value: "show", label: "Show" },
              { value: "hide", label: "Hide" },
            ]}
            onChange={(phone) => set({ phone }, "phone")}
          />
        </Setting>
      ) : null}
      <ActionRow
        onRemove={
          part.kind === "chart"
            ? undefined
            : () => {
                if (!apply((now) => edits.removePart(now, part.id)))
                  onSelect(null);
              }
        }
      >
        <IconButton
          label="Move earlier"
          icon={<ArrowUp aria-hidden="true" />}
          variant="ghost"
          size="icon-sm"
          disabled={index <= 0}
          data-move="earlier"
          onClick={() => apply((now) => edits.movePart(now, part.id, -1))}
        />
        <IconButton
          label="Move later"
          icon={<ArrowDown aria-hidden="true" />}
          variant="ghost"
          size="icon-sm"
          disabled={index >= chart.parts.length - 1}
          data-move="later"
          onClick={() => apply((now) => edits.movePart(now, part.id, 1))}
        />
      </ActionRow>
    </>
  );
}

/** What a step of the walkthrough says and shows. */
function StepInspector({
  chart,
  stepId,
  apply,
}: Pick<ChartInspectorProps, "chart" | "apply"> & { stepId: string }) {
  const step = chart.steps.find((item) => item.id === stepId);
  if (!step) return null;
  const shown = edits.shownState(chart, stepId);
  const unit = computeChartValues(chart).unit;
  return (
    <>
      <Setting name="Title">
        <TextField
          label="Title"
          value={step.title}
          commit={(title) =>
            apply(
              (now) => edits.renameStep(now, stepId, title),
              `step.${stepId}.title`,
            )
          }
        />
      </Setting>
      <Setting name="Narration">
        <TextField
          label="Narration"
          value={step.narration}
          multiline
          commit={(text) =>
            apply(
              (now) => edits.setStepNarration(now, stepId, text),
              `step.${stepId}.narration`,
            )
          }
        />
      </Setting>
      {chart.marks.length > 0 ? (
        <Section
          title="This step shows"
          names={chart.marks.map((mark) => markSummary(mark, unit))}
        >
          {chart.marks.map((mark) => (
            <Setting key={mark.id} name={markSummary(mark, unit)}>
              <SwitchRow
                label={`${MARK_LABELS[mark.kind]}: ${markSummary(mark, unit)}`}
                checked={shown.marks.includes(mark.id)}
                onChange={(on) =>
                  apply((now) =>
                    edits.setStepState(now, stepId, {
                      marks: on
                        ? [...shown.marks, mark.id]
                        : shown.marks.filter((id) => id !== mark.id),
                    }),
                  )
                }
              />
            </Setting>
          ))}
        </Section>
      ) : null}
      <EmphasisFields
        chart={chart}
        emphasis={shown.emphasis}
        onChange={(emphasis) =>
          apply((now) =>
            edits.setStepState(now, stepId, {
              emphasis: { ...shown.emphasis, ...emphasis },
            }),
          )
        }
      />
    </>
  );
}

// ---------------------------------------------------------------- the chart's settings

const NO_PANELS = "__none__";
const ADD_PARTS = [
  ["figure", "One number from the data, with its label"],
  ["text", "A few sentences beside or under the chart"],
] as const;
const ADD_MARKS = [
  ["reference-line", "A target, limit or average to read against"],
  ["range", "A period or a band of values"],
  ["note", "One sentence where it happened"],
] as const;

function ChartSettings({
  chart,
  apply,
  onSelect,
}: Pick<ChartInspectorProps, "chart" | "apply" | "onSelect">) {
  const values = computeChartValues(chart);
  const textColumns = chart.data.columns.filter(
    (column) => column.type === "text",
  );
  const partDetail = (part: ChartPart) =>
    part.kind === "figure"
      ? FIGURE_LABELS[part.value]
      : part.kind === "text"
        ? part.text
        : WIDTH_LABELS[part.width];
  /** Makes an edit that adds a thing, and selects the thing it added. */
  const addAndSelect = (
    edit: (chart: Chart) => ChartEditResult,
    kind: "part" | "mark",
  ) => {
    const list = (from: Chart) => (kind === "part" ? from.parts : from.marks);
    const before = new Set(list(chart).map((item) => item.id));
    let added: string | undefined;
    const refused = apply((now) => {
      const result = edit(now);
      if (result.chart)
        added = list(result.chart).find((item) => !before.has(item.id))?.id;
      return result;
    });
    if (!refused && added) onSelect({ kind, id: added });
  };
  return (
    <>
      <Section title="Form" names={["Form", "Change form", "Name"]}>
        <Setting name="Change form">
          <div className="flex items-center justify-between gap-3">
            <span data-form-name="">{formLabel(chart.form)}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary" size="sm" data-change-form="">
                  Change form
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="max-h-80 overflow-y-auto"
              >
                {CHART_FORMS.filter((form) => form.buildable && !form.card).map(
                  (form) => (
                    <DropdownMenuItem
                      key={form.id}
                      data-form={form.id}
                      onSelect={() =>
                        apply((now) => edits.setForm(now, form.id))
                      }
                    >
                      {form.label}
                    </DropdownMenuItem>
                  ),
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </Setting>
        <More>
          <Setting name="Name">
            <TextField
              label="Name"
              value={chart.title}
              description="What the chart is called in lists. The reader sees the headline."
              commit={(title) =>
                apply((now) => edits.setTitle(now, title), "title")
              }
            />
          </Setting>
        </More>
      </Section>

      <Section
        title="Parts"
        names={["Parts", ...chart.parts.map((part) => PART_LABELS[part.kind])]}
        end={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Add a part"
                data-add="part"
              >
                <Plus aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {ADD_PARTS.map(([kind, detail]) => (
                <DropdownMenuItem
                  key={kind}
                  data-add-part={kind}
                  className="flex-col items-start gap-0.5"
                  onSelect={() =>
                    addAndSelect((now) => edits.addPart(now, kind), "part")
                  }
                >
                  <span>{PART_LABELS[kind]}</span>
                  <span className="text-xs text-muted-foreground">
                    {detail}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
        <div className="flex flex-col">
          {chart.parts.map((part) => (
            <Setting key={part.id} name={PART_LABELS[part.kind]}>
              <ListRow
                kind={PART_LABELS[part.kind]}
                detail={partDetail(part)}
                row={part.id}
                onClick={() => onSelect({ kind: "part", id: part.id })}
              />
            </Setting>
          ))}
        </div>
      </Section>

      <Section
        title="Panels"
        names={[
          "Panels",
          "One small chart per",
          "Order",
          "Same scale in every panel",
        ]}
      >
        <Setting name="One small chart per">
          <FieldRow label="One small chart per">
            <Select
              value={chart.panels?.by ?? NO_PANELS}
              onValueChange={(by) =>
                apply((now) =>
                  edits.setPanels(now, by === NO_PANELS ? null : { by }),
                )
              }
            >
              <SelectTrigger data-panels-by="">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_PANELS}>None, one chart</SelectItem>
                {textColumns.map((column) => (
                  <SelectItem key={column.key} value={column.key}>
                    {column.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRow>
        </Setting>
        {chart.panels ? (
          <>
            <Setting name="Order">
              <FieldRow label="Order">
                <Select
                  value={chart.panels.order}
                  onValueChange={(order) =>
                    apply((now) =>
                      edits.setPanels(now, {
                        order: order as NonNullable<Chart["panels"]>["order"],
                      }),
                    )
                  }
                >
                  <SelectTrigger data-panels-order="">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="data">As in the data</SelectItem>
                    <SelectItem value="lowest-last-first">
                      Lowest last value first
                    </SelectItem>
                    <SelectItem value="highest-last-first">
                      Highest last value first
                    </SelectItem>
                  </SelectContent>
                </Select>
              </FieldRow>
            </Setting>
            <More>
              <Setting name="Same scale in every panel">
                <SwitchRow
                  label="Same scale in every panel"
                  checked={chart.panels.sharedScale}
                  onChange={(sharedScale) =>
                    apply((now) => edits.setPanels(now, { sharedScale }))
                  }
                />
              </Setting>
            </More>
          </>
        ) : null}
      </Section>

      <Section
        title="On the chart"
        names={[
          "On the chart",
          "Emphasis",
          "Rule",
          "Series",
          ...chart.marks.map((mark) => MARK_LABELS[mark.kind]),
        ]}
        end={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Add to the chart"
                data-add="mark"
              >
                <Plus aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {ADD_MARKS.map(([kind, detail]) => (
                <DropdownMenuItem
                  key={kind}
                  data-add-mark={kind}
                  className="flex-col items-start gap-0.5"
                  onSelect={() =>
                    addAndSelect((now) => edits.addMark(now, kind), "mark")
                  }
                >
                  <span>{MARK_LABELS[kind]}</span>
                  <span className="text-xs text-muted-foreground">
                    {detail}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
        {chart.marks.length > 0 ? (
          <div className="flex flex-col">
            {chart.marks.map((mark) => (
              <Setting key={mark.id} name={MARK_LABELS[mark.kind]}>
                <ListRow
                  kind={MARK_LABELS[mark.kind]}
                  detail={markSummary(mark, values.unit)}
                  row={mark.id}
                  onClick={() => onSelect({ kind: "mark", id: mark.id })}
                />
              </Setting>
            ))}
          </div>
        ) : null}
        <EmphasisFields
          chart={chart}
          emphasis={chart.emphasis}
          onChange={(emphasis) =>
            apply((now) => edits.setEmphasis(now, emphasis))
          }
        />
      </Section>

      <Section title="Texts" names={["Texts", ...Object.values(SLOT_LABELS)]}>
        {(Object.keys(SLOT_LABELS) as TextSlot[]).map((slot) => (
          <Setting key={slot} name={SLOT_LABELS[slot]}>
            <SwitchRow
              label={SLOT_LABELS[slot]}
              checked={chart.text[slot].show}
              onChange={(show) =>
                apply((now) => edits.setTextShown(now, slot, show))
              }
            />
          </Setting>
        ))}
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- the inspector's body

/** The body of the inspector: the search field, then what the selection edits. */
export function ChartInspector(props: ChartInspectorProps) {
  const { chart, selection, stepId, apply, onSelect } = props;
  const [query, setQuery] = useState("");
  const searchId = useId();
  const mark =
    selection?.kind === "mark"
      ? chart.marks.find((item) => item.id === selection.id)
      : undefined;
  const part =
    selection?.kind === "part"
      ? chart.parts.find((item) => item.id === selection.id)
      : undefined;
  const panelKey = selection?.kind === "panel" ? selection.id : undefined;
  let body: ReactNode = null;
  if (!selection)
    body = stepId ? (
      <StepInspector chart={chart} stepId={stepId} apply={apply} />
    ) : (
      <ChartSettings chart={chart} apply={apply} onSelect={onSelect} />
    );
  else if (selection.kind === "headline" || selection.kind === "subheader")
    body = (
      <TextsInspector
        key={selection.kind}
        chart={chart}
        apply={apply}
        slots={
          selection.kind === "headline"
            ? ["headline", "subheader"]
            : ["subheader", "headline"]
        }
      />
    );
  else if (selection.kind === "source")
    body = <TextsInspector chart={chart} apply={apply} slots={["source"]} />;
  else if (mark)
    body = (
      <MarkInspector
        key={mark.id}
        chart={chart}
        mark={mark}
        apply={apply}
        onSelect={onSelect}
      />
    );
  else if (part)
    body = (
      <PartInspector
        key={part.id}
        chart={chart}
        part={part}
        apply={apply}
        onSelect={onSelect}
      />
    );
  else if (panelKey !== undefined)
    body = (
      <EmphasisFields
        chart={chart}
        emphasis={
          chart.emphasis.mode === "pick" && chart.emphasis.pick !== panelKey
            ? { ...chart.emphasis, mode: "off" }
            : chart.emphasis
        }
        pickLabel="This one"
        pick={panelKey}
        onChange={(emphasis) =>
          apply((now) => edits.setEmphasis(now, emphasis))
        }
      />
    );
  return (
    <SearchContext.Provider value={query.trim().toLowerCase()}>
      <div
        data-part="chart-inspector"
        data-selection={selection?.kind ?? (stepId ? "step" : "chart")}
        className="flex flex-col gap-5"
      >
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Label htmlFor={searchId} className="sr-only">
            Find a setting
          </Label>
          <Input
            id={searchId}
            type="search"
            placeholder="Find a setting"
            value={query}
            className="ps-8"
            data-setting-search=""
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </div>
        {body}
      </div>
    </SearchContext.Provider>
  );
}

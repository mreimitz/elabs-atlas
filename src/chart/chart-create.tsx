/**
 * DG-555: the chart Create step, in pieces a dialog lays out in its own frame. The reader's
 * question comes first: ten questions as a list, the forms that answer the chosen one as cards,
 * each with one line on what the form tells. A search field finds a form by its name or a common
 * one ("bridge", "cascade"); pasted data adds "Fits your data", the forms that can draw it, and
 * marks each fitting card with the reason; a house template (Public › Templates) is a start like
 * the three arrangements. A form the sheet cannot draw yet carries "Coming next" and cannot be
 * chosen. The state is `useChartCreate`'s; the text Create sends is `newChartText`'s (pure).
 *
 * The Create dialog lays `ChartFormFields` beside its name and `ChartStartFields` under its
 * folder; a document's Insert › Chart does the same in its own dialog (DG-555 part B).
 */
import { useId, useMemo, useState, type ReactNode } from "react";
import {
  AreaChart,
  BarChart3,
  BarChartHorizontal,
  Calendar,
  CandlestickChart,
  CheckCircle2,
  Filter,
  Gauge,
  GitBranch,
  Grid3x3,
  Hash,
  Layers,
  LayoutTemplate,
  LineChart,
  Map as MapIcon,
  Network,
  PieChart,
  Radar,
  ScatterChart,
  Search,
  Table,
  Target,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import {
  Button,
  Input,
  Label,
  Text,
  Textarea,
  cn,
} from "@elabs-ai/components-ui";
import { ChoiceCards, type ChoiceCard } from "../home/choice-cards";
import {
  CHART_FORMS,
  CHART_QUESTIONS,
  chartForm,
  formsForQuestion,
  type ChartForm,
  type ChartQuestionId,
} from "../spec/chart-schema.mjs";
import { loadChart } from "../spec/chart-source.mjs";
import {
  CHART_STARTER_LABELS,
  type ChartStarterId,
} from "../spec/chart-starters.mjs";
import {
  CHART_DEFAULT_START,
  formFit,
  newChartText,
  readPasted,
  searchForms,
  type FormFit,
} from "./chart-create-model.mjs";

/** What each form tells, in one line. */
const FORM_CAPTIONS: Record<string, string> = {
  line: "How values move over time, one line per series.",
  area: "A total over time, its size filled in.",
  "stacked-area": "A total over time and what it is made of.",
  stream: "How the shares of a total swell and shrink over time.",
  columns: "One value per period, period by period.",
  slope: "Who rose and who fell between two points in time.",
  "rank-over-time": "How the order of the series changes over time.",
  calendar: "A value for every day, laid out as weeks and months.",
  candlestick: "Open, high, low and close of a price per period.",
  bars: "A few values side by side.",
  "ranked-bars": "Values in order, the largest first.",
  "grouped-bars": "Several series compared within each group.",
  "stacked-bars": "Totals side by side, and what each is made of.",
  "dot-plot": "Values on one scale, without the weight of bars.",
  radar: "The profile of a few things over several measures.",
  "parallel-lines": "Many things compared over several measures at once.",
  "two-point-rows": "Where each row started and where it is now.",
  "arrow-plot": "The direction and the size of each row's move.",
  "target-bar": "One value against its target and its ranges.",
  "bars-against-reference": "Which bars reach the line and which fall short.",
  "area-against-threshold":
    "When a value was above the limit, and by how much.",
  "before-after": "The same things before and after one event.",
  pie: "A few shares of one whole.",
  donut: "Shares of one whole, with the total in the middle.",
  treemap: "Many shares of one whole, grouped.",
  "unit-chart": "A share shown as counted units, such as 7 of 100.",
  waterfall: "How gains and losses lead from one total to the next.",
  "bridge-subtotals": "The steps between two totals, with stops on the way.",
  "driver-tree": "Which inputs a result is made of, level by level.",
  histogram: "How often each range of values occurs.",
  box: "The middle, the spread and the outliers of each group.",
  strip: "Every single value of each group as a mark.",
  scatter: "How two measures relate, one mark per thing.",
  bubble: "Two measures and a size, one bubble per thing.",
  density: "Where the values pile up, as a smooth curve.",
  "heat-grid": "A value for every pair of two categories, by shade.",
  "cohort-grid": "How each starting group holds up period by period.",
  funnel: "How many remain after each stage.",
  flow: "How much moves from each stage to the next.",
  tree: "What belongs under what.",
  network: "What is connected to what.",
  "filled-map": "A value for each region, by shade.",
  "symbol-map": "A value at each place, by the size of its mark.",
  "key-figure": "One number, large, with what it means.",
  "figure-with-trend": "One number and the path that led to it.",
  gauge: "One value on its scale from low to high.",
  "table-with-small-charts": "Rows of numbers, each with its own small chart.",
};

const QUESTION_ICONS: Record<ChartQuestionId, LucideIcon> = {
  change: LineChart,
  compare: BarChartHorizontal,
  goal: Target,
  whole: PieChart,
  drivers: TrendingUp,
  spread: ScatterChart,
  pattern: Grid3x3,
  flow: Filter,
  place: MapIcon,
  number: Hash,
};
const FORM_ICONS: Record<string, LucideIcon> = {
  area: AreaChart,
  "stacked-area": Layers,
  stream: Layers,
  columns: BarChart3,
  calendar: Calendar,
  candlestick: CandlestickChart,
  radar: Radar,
  "bars-against-reference": BarChart3,
  "area-against-threshold": AreaChart,
  waterfall: BarChart3,
  histogram: BarChart3,
  "driver-tree": GitBranch,
  tree: GitBranch,
  network: Network,
  gauge: Gauge,
  "table-with-small-charts": Table,
};

export const CHART_CREATE_LABELS = {
  questions: "What should the reader see",
  fitsQuestion: "Fits your data",
  search: "Find a form by name",
  searchForms: "Forms with that name",
  fitForms: "Forms that fit your data",
  noForm: "No form with that name.",
  noFit: "No form fits this data yet. Choose a question to pick a form anyway.",
  fits: "Fits your data",
  comingNext: "Coming next",
  refused: (label: string) =>
    `${label} is coming next; it cannot be created yet.`,
  chooseForm: "Choose a form for the chart.",
  starts: "Start from",
  startsNote:
    "Headline, subheader and source line belong to every chart; a note, a byline, a data download and a logo can be switched on. A chart holds up to six parts in up to three rows, and parts can be added or removed later.",
  template: "From Public › Templates.",
  cardForm: (label: string, asks: string) =>
    `${label} answers "${asks}" It starts with example figures, a headline, a subheader and a source line; replace them with your own.`,
  data: "Your data",
  dataHint:
    "Optional. Paste cells from a spreadsheet, or lines of comma-separated values; the first row names the columns.",
  create: "Create chart and open",
} as const;

function FormPicture({ form }: { form: ChartForm }) {
  const Icon =
    FORM_ICONS[form.id] ??
    (form.questions[0] ? QUESTION_ICONS[form.questions[0]] : LineChart);
  return (
    <span className="flex h-full items-center justify-center text-muted-foreground">
      <Icon aria-hidden="true" className="size-6" />
    </span>
  );
}

/** A sketch of where the parts sit around the chart. */
function LayoutPicture({ starter }: { starter: ChartStarterId }) {
  const block = "rounded-xs bg-muted-foreground/40";
  const chart = <span className={`${block} min-h-0 flex-1`} />;
  const figures = (
    <span className="flex h-2.5 gap-1">
      <span className={`${block} flex-1`} />
      <span className={`${block} flex-1`} />
      <span className={`${block} flex-1`} />
    </span>
  );
  let body: ReactNode = chart;
  if (starter === "figures-above")
    body = (
      <>
        {figures}
        {chart}
      </>
    );
  if (starter === "figures-and-note")
    body = (
      <>
        {figures}
        <span className="flex min-h-0 flex-1 gap-1">
          <span className={`${block} flex-[2]`} />
          <span className={`${block} flex-1 opacity-60`} />
        </span>
      </>
    );
  if (starter === "two-charts")
    body = (
      <>
        {figures}
        <span className="flex min-h-0 flex-1 gap-1">
          <span className={`${block} flex-1`} />
          <span className="flex flex-1 items-end gap-0.5">
            <span className={`${block} h-3/5 flex-1`} />
            <span className={`${block} h-4/5 flex-1`} />
            <span className={`${block} h-2/5 flex-1`} />
            <span className={`${block} h-full flex-1`} />
          </span>
        </span>
      </>
    );
  if (starter === "small-charts")
    body = (
      <>
        <span className={`${block} min-h-0 flex-[2]`} />
        <span className="flex min-h-0 flex-1 gap-1">
          <span className={`${block} flex-1`} />
          <span className={`${block} flex-1`} />
          <span className={`${block} flex-1`} />
        </span>
      </>
    );
  return <span className="flex h-full flex-col gap-1 p-1">{body}</span>;
}

const ARRANGEMENTS: readonly ChartStarterId[] = [
  "chart-only",
  "figures-above",
  "figures-and-note",
  "two-charts",
  "small-charts",
];

/** A house template a chart may start from: a chart of Public › Templates. */
export interface ChartTemplate {
  id: string;
  title: string;
  text: string;
}

/** A start's ID for a template: never one of the arrangements' IDs. */
export const chartTemplateStart = (id: string) => `template:${id}`;

/** Where the form cards come from: a question, a search, or the pasted data. */
export type ChartFormView = "question" | "search" | "data";

/** The Create step's state and what follows from it; give it to both field groups. */
export interface ChartCreateState {
  question: ChartQuestionId;
  query: string;
  view: ChartFormView;
  /** The cards shown, in order. */
  forms: readonly ChartForm[];
  /** The form a chart is made in: the one picked while shown, else the first shown. */
  chosen: ChartForm | null;
  start: string;
  templates: readonly ChartTemplate[];
  pasted: string;
  /** Why the pasted text makes no chart; "" when it does or is empty. */
  dataError: string;
  /** Whether there is pasted data that can be read. */
  hasData: boolean;
  fitOf(formId: string): FormFit;
  /** The line under the cards: a refusal, or why the chosen form fits the data. */
  status: string;
  chooseQuestion(id: ChartQuestionId): void;
  chooseFitting(): void;
  search(query: string): void;
  chooseForm(id: string): void;
  refuseForm(id: string): void;
  chooseStart(id: string): void;
  paste(text: string): void;
  /** The new chart's text under `name`, or why there is none. */
  textFor(name: string): { text: string; error: string };
}

/** The Create step's state; `templates` are the house templates offered after the arrangements. */
export function useChartCreate(
  templates: readonly ChartTemplate[] = [],
): ChartCreateState {
  const [question, setQuestion] = useState<ChartQuestionId>("change");
  const [form, setForm] = useState("line");
  const [start, setStart] = useState<string>(CHART_DEFAULT_START);
  const [query, setQuery] = useState("");
  const [pasted, setPasted] = useState("");
  const [byData, setByData] = useState(false);
  const [refused, setRefused] = useState("");

  const read = useMemo(() => readPasted(pasted), [pasted]);
  const fits = useMemo(
    () =>
      new Map(
        CHART_FORMS.map((item) => [item.id, formFit(item.id, read.profile)]),
      ),
    [read.profile],
  );
  const fitOf = (formId: string): FormFit =>
    fits.get(formId) ?? { fits: null, reason: "" };
  const needle = query.trim();
  const view: ChartFormView =
    needle !== "" ? "search" : byData && read.profile ? "data" : "question";
  const forms =
    view === "search"
      ? searchForms(needle)
      : view === "data"
        ? CHART_FORMS.filter((item) => fitOf(item.id).fits === true)
        : formsForQuestion(question);
  const chosen =
    forms.find((item) => item.id === form && item.buildable) ??
    forms.find((item) => item.buildable) ??
    null;
  const template = templates.find(
    (entry) => chartTemplateStart(entry.id) === start,
  );
  const status =
    refused || (read.profile && chosen ? fitOf(chosen.id).reason : "");

  return {
    question,
    query,
    view,
    forms,
    chosen,
    start,
    templates,
    pasted,
    dataError: read.error,
    hasData: read.profile !== null,
    fitOf,
    status,
    chooseQuestion: (id) => {
      setQuery("");
      setByData(false);
      setRefused("");
      setQuestion(id);
    },
    chooseFitting: () => {
      setQuery("");
      setRefused("");
      setByData(true);
    },
    search: (next) => {
      setQuery(next);
      setRefused("");
    },
    chooseForm: (id) => {
      setForm(id);
      setRefused("");
    },
    refuseForm: (id) =>
      setRefused(CHART_CREATE_LABELS.refused(chartForm(id)?.label ?? id)),
    chooseStart: (id) => {
      setStart(id);
      // A template is made in its own form: show it chosen, under its first question.
      const picked = templates.find(
        (entry) => chartTemplateStart(entry.id) === id,
      );
      const own = picked
        ? chartForm(loadChart(picked.text).chart?.form ?? "")
        : null;
      if (!own?.buildable || own.card) return;
      setForm(own.id);
      setRefused("");
      if (view === "question" && !own.questions.includes(question))
        setQuestion(own.questions[0]!);
    },
    paste: (text) => {
      setPasted(text);
      setRefused("");
      const next = readPasted(text);
      // Data that some form can draw shows those forms; none, or none left, the question again.
      const anyFit =
        next.profile !== null &&
        CHART_FORMS.some(
          (item) => formFit(item.id, next.profile).fits === true,
        );
      setByData(anyFit);
      if (anyFit) setQuery("");
    },
    textFor: (name) =>
      chosen
        ? newChartText({
            form: chosen.id,
            start: (template ? CHART_DEFAULT_START : start) as ChartStarterId,
            template: template?.text ?? null,
            pasted,
            name,
          })
        : { text: "", error: CHART_CREATE_LABELS.chooseForm },
  };
}

/**
 * The question list, the search field and the form cards, with the line that says why a form
 * fits or cannot be chosen. `titleEnd` sits at the end of the heading row (the dialog's key hint).
 */
export function ChartFormFields({
  step,
  titleEnd,
}: {
  step: ChartCreateState;
  titleEnd?: ReactNode;
}) {
  const ids = useId();
  const cards: ChoiceCard<string>[] = step.forms.map((item) => {
    const fit = step.fitOf(item.id);
    return {
      id: item.id,
      label: item.label,
      illustration: <FormPicture form={item} />,
      caption: FORM_CAPTIONS[item.id] ?? item.asks ?? undefined,
      unavailable: item.buildable
        ? undefined
        : { badge: CHART_CREATE_LABELS.comingNext },
      mark: fit.fits === true ? CHART_CREATE_LABELS.fits : undefined,
    };
  });
  const title =
    step.view === "search"
      ? CHART_CREATE_LABELS.searchForms
      : step.view === "data"
        ? CHART_CREATE_LABELS.fitForms
        : (CHART_QUESTIONS.find((item) => item.id === step.question)?.label ??
          CHART_CREATE_LABELS.questions);
  const fitting = CHART_FORMS.filter(
    (item) => step.fitOf(item.id).fits === true,
  ).length;
  const entry = (
    key: string,
    current: boolean,
    icon: LucideIcon,
    label: string,
    onClick: () => void,
    data: Record<`data-${string}`, string>,
  ) => {
    const Icon = icon;
    return (
      <li key={key}>
        <Button
          type="button"
          variant={current ? "secondary" : "ghost"}
          size="sm"
          aria-current={current ? "true" : undefined}
          {...data}
          className="h-auto min-h-8 w-full justify-start gap-2 py-1.5 text-start font-normal whitespace-normal"
          onClick={onClick}
        >
          <Icon aria-hidden="true" className="shrink-0" />
          {label}
        </Button>
      </li>
    );
  };
  return (
    <div
      data-part="chart-create"
      className="@container flex min-w-0 flex-col gap-2"
    >
      <div className="flex min-h-6 items-center justify-between gap-2">
        <Text variant="eyebrow" tone="muted" id={`${ids}-questions`}>
          {CHART_CREATE_LABELS.questions}
        </Text>
        {titleEnd}
      </div>
      <div className="grid min-w-0 gap-3 @min-[34rem]:grid-cols-[11.5rem_minmax(0,1fr)] @min-[34rem]:gap-4">
        <nav aria-labelledby={`${ids}-questions`} className="min-w-0">
          <ul className="m-0 flex list-none flex-row flex-wrap gap-1 p-0 @min-[34rem]:flex-col">
            {step.hasData && fitting > 0
              ? entry(
                  "fits",
                  step.view === "data",
                  CheckCircle2,
                  `${CHART_CREATE_LABELS.fitsQuestion} (${fitting})`,
                  step.chooseFitting,
                  { "data-question": "fits" },
                )
              : null}
            {CHART_QUESTIONS.map((item) =>
              entry(
                item.id,
                step.view === "question" && item.id === step.question,
                QUESTION_ICONS[item.id],
                item.label,
                () => step.chooseQuestion(item.id),
                { "data-question": item.id },
              ),
            )}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-col gap-3">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Label htmlFor={`${ids}-search`} className="sr-only">
              {CHART_CREATE_LABELS.search}
            </Label>
            <Input
              id={`${ids}-search`}
              type="search"
              placeholder={CHART_CREATE_LABELS.search}
              value={step.query}
              className="ps-8"
              autoComplete="off"
              data-form-search=""
              onChange={(event) => step.search(event.currentTarget.value)}
            />
          </div>

          {cards.length > 0 ? (
            <ChoiceCards
              title={title}
              labelId={`${ids}-forms`}
              cards={cards}
              value={step.chosen?.id ?? ""}
              onChange={step.chooseForm}
              onRefuse={step.refuseForm}
              dataAttribute="data-form"
              wide
            />
          ) : (
            <p
              className="m-0 text-caption text-muted-foreground"
              data-no-form=""
            >
              {step.view === "data"
                ? CHART_CREATE_LABELS.noFit
                : CHART_CREATE_LABELS.noForm}
            </p>
          )}
          <p
            role="status"
            data-part="chart-create-status"
            className="m-0 min-h-5 text-caption text-muted-foreground"
          >
            {step.status}
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * What the chart starts from (the arrangements, then the house templates) and the
 * author's own data. A key-figure card form starts from its own example figures: its line
 * replaces the starts.
 */
export function ChartStartFields({ step }: { step: ChartCreateState }) {
  const ids = useId();
  const chosen = step.chosen;
  const cards: ChoiceCard<string>[] = [
    ...ARRANGEMENTS.map((id) => ({
      id: id as string,
      label: CHART_STARTER_LABELS[id],
      illustration: <LayoutPicture starter={id} />,
    })),
    ...step.templates.map((template) => ({
      id: chartTemplateStart(template.id),
      label: template.title,
      caption: CHART_CREATE_LABELS.template,
      illustration: (
        <span className="flex size-full items-center justify-center text-muted-foreground">
          <LayoutTemplate aria-hidden="true" className="size-6" />
        </span>
      ),
    })),
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {chosen?.card ? (
        <p
          className="m-0 text-caption text-muted-foreground"
          data-part="chart-create-cards"
        >
          {CHART_CREATE_LABELS.cardForm(chosen.label, chosen.asks ?? "")}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <ChoiceCards
            title={CHART_CREATE_LABELS.starts}
            labelId={`${ids}-starts`}
            cards={cards}
            value={step.start}
            onChange={step.chooseStart}
            dataAttribute="data-starter"
          />
          <p className="m-0 text-caption text-muted-foreground">
            {CHART_CREATE_LABELS.startsNote}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-2" data-slot="chart-create-data">
        <Label htmlFor={`${ids}-data`}>{CHART_CREATE_LABELS.data}</Label>
        <Textarea
          id={`${ids}-data`}
          rows={4}
          value={step.pasted}
          spellCheck={false}
          aria-describedby={`${ids}-data-hint`}
          aria-invalid={step.dataError ? true : undefined}
          className="font-mono text-meta"
          onChange={(event) => step.paste(event.currentTarget.value)}
        />
        <p
          id={`${ids}-data-hint`}
          className={cn(
            "m-0 text-caption",
            step.dataError ? "text-destructive-text" : "text-muted-foreground",
          )}
        >
          {step.dataError || CHART_CREATE_LABELS.dataHint}
        </p>
      </div>
    </div>
  );
}

export interface ChartCreateProps {
  /** The new chart's text. */
  onCreate: (source: string) => void;
}

/** The step on a page of its own (the RS-42 spike): both field groups and a Create button. */
export function ChartCreate({ onCreate }: ChartCreateProps) {
  const step = useChartCreate();
  const made = step.textFor("Untitled");
  return (
    <div className="grid min-h-0 gap-6 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <ChartFormFields step={step} />
      <div className="flex min-w-0 flex-col gap-4">
        <ChartStartFields step={step} />
        <div className="flex justify-end">
          <Button
            data-action="create-chart"
            disabled={made.error !== ""}
            onClick={() => onCreate(made.text)}
          >
            {CHART_CREATE_LABELS.create}
          </Button>
        </div>
      </div>
    </div>
  );
}

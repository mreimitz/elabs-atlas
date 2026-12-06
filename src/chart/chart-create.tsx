/**
 * DG-555: the content of the Create step for a chart. The reader's question comes first: ten
 * questions on the left, the forms that answer the chosen one as cards, each with one line on
 * what the form tells. A search field finds a form by name across all questions. A form the
 * sheet cannot draw yet is shown with a "Coming next" badge and cannot be chosen. "Around the
 * chart" picks one of the chart format's starters; `onCreate` gets the new chart's text.
 *
 * Content only: the Create dialog that will hold it is not changed here.
 */
import { useId, useState, type ReactNode } from "react";
import {
  AreaChart,
  BarChart3,
  BarChartHorizontal,
  Calendar,
  CandlestickChart,
  Filter,
  Gauge,
  GitBranch,
  Grid3x3,
  Hash,
  Layers,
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
import { Button, Input, Label } from "@elabs-ai/components-ui";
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
  CHART_CARD_STARTERS,
  CHART_STARTERS,
  type ChartStarterId,
} from "../spec/chart-starters.mjs";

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

const COMING_NEXT = "Coming next";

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
  return <span className="flex h-full flex-col gap-1 p-1">{body}</span>;
}

const STARTER_CARDS: readonly ChoiceCard<ChartStarterId>[] = [
  {
    id: "chart-only",
    label: "Chart only",
    illustration: <LayoutPicture starter="chart-only" />,
  },
  {
    id: "figures-above",
    label: "Key figures above",
    illustration: <LayoutPicture starter="figures-above" />,
  },
  {
    id: "figures-and-note",
    label: "Key figures and a note",
    illustration: <LayoutPicture starter="figures-and-note" />,
  },
];

/**
 * The text of a new chart: the starter, in the chosen form. A key-figure card form has one
 * starter of its own, with its measures and cards; the choice "around the chart" does not
 * apply to it.
 */
export function newChartSource(form: string, starter: ChartStarterId): string {
  const cards = (CHART_CARD_STARTERS as Record<string, string | undefined>)[
    form
  ];
  if (chartForm(form)?.card && cards) return cards;
  return CHART_STARTERS[starter].replace(/^form: .*$/m, `form: ${form}`);
}

export interface ChartCreateProps {
  /** The new chart's text. */
  onCreate: (source: string) => void;
}

export function ChartCreate({ onCreate }: ChartCreateProps) {
  const [question, setQuestion] = useState<ChartQuestionId>("change");
  const [form, setForm] = useState("line");
  const [starter, setStarter] = useState<ChartStarterId>("figures-above");
  const [query, setQuery] = useState("");
  const [refused, setRefused] = useState("");
  const searchId = useId();
  const formsLabel = useId();
  const startersLabel = useId();

  const needle = query.trim().toLowerCase();
  const forms =
    needle === ""
      ? formsForQuestion(question)
      : CHART_FORMS.filter((item) => item.label.toLowerCase().includes(needle));
  // The chosen form while it is shown; else the first form shown that can be created.
  const chosen =
    forms.find((item) => item.id === form && item.buildable) ??
    forms.find((item) => item.buildable) ??
    null;
  const cards: ChoiceCard<string>[] = forms.map((item) => ({
    id: item.id,
    label: item.label,
    illustration: <FormPicture form={item} />,
    caption: FORM_CAPTIONS[item.id] ?? item.asks ?? undefined,
    unavailable: item.buildable ? undefined : { badge: COMING_NEXT },
  }));

  const create = () => {
    if (!chosen) return;
    const source = newChartSource(chosen.id, starter);
    const loaded = loadChart(source);
    if (!loaded.chart) {
      setRefused(
        loaded.diagnostics[0]?.message ?? "This chart cannot be created.",
      );
      return;
    }
    onCreate(source);
  };

  return (
    <div
      data-part="chart-create"
      className="grid min-h-0 gap-6 md:grid-cols-[15rem_minmax(0,1fr)]"
    >
      <nav aria-label="What should the reader see" className="min-w-0">
        <h2 className="m-0 mb-2 text-xs font-semibold text-muted-foreground">
          What should the reader see
        </h2>
        <ul className="m-0 flex list-none flex-row flex-wrap gap-1 p-0 md:flex-col">
          {CHART_QUESTIONS.map((item) => {
            const Icon = QUESTION_ICONS[item.id];
            const current = needle === "" && item.id === question;
            return (
              <li key={item.id}>
                <Button
                  variant={current ? "secondary" : "ghost"}
                  size="sm"
                  aria-current={current ? "true" : undefined}
                  data-question={item.id}
                  className="w-full justify-start gap-2 font-normal"
                  onClick={() => {
                    setQuery("");
                    setRefused("");
                    setQuestion(item.id);
                  }}
                >
                  <Icon aria-hidden="true" />
                  {item.label}
                </Button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="flex min-w-0 flex-col gap-5">
        <div className="relative max-w-sm">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Label htmlFor={searchId} className="sr-only">
            Find a form by name
          </Label>
          <Input
            id={searchId}
            type="search"
            placeholder="Find a form by name"
            value={query}
            className="ps-8"
            data-form-search=""
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setRefused("");
            }}
          />
        </div>

        {cards.length > 0 ? (
          <ChoiceCards
            title={
              needle === ""
                ? (CHART_QUESTIONS.find((item) => item.id === question)
                    ?.label ?? "Forms")
                : "Forms with that name"
            }
            labelId={formsLabel}
            cards={cards}
            value={chosen?.id ?? ""}
            onChange={(id) => {
              setForm(id);
              setRefused("");
            }}
            onRefuse={(id) =>
              setRefused(
                `${forms.find((item) => item.id === id)?.label ?? id} is coming next; it cannot be created yet.`,
              )
            }
            dataAttribute="data-form"
            wide
          />
        ) : (
          <p className="m-0 text-sm text-muted-foreground" data-no-form="">
            No form with that name.
          </p>
        )}
        <p
          role="status"
          data-part="chart-create-status"
          className="m-0 min-h-5 text-sm text-muted-foreground"
        >
          {refused}
        </p>

        {chosen?.card ? (
          <p
            className="m-0 text-xs text-muted-foreground"
            data-part="chart-create-cards"
          >
            {chosen.label} answers "{chosen.asks}" It starts with example
            figures, a headline, a subheader and a source line; replace them
            with your own.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <ChoiceCards
              title="Around the chart"
              labelId={startersLabel}
              cards={STARTER_CARDS}
              value={starter}
              onChange={setStarter}
              dataAttribute="data-starter"
              wide
            />
            <p className="m-0 text-xs text-muted-foreground">
              Headline, subheader and source line belong to every chart. Parts
              can be added or removed later.
            </p>
          </div>
        )}

        <div className="flex justify-end">
          <Button
            data-action="create-chart"
            disabled={!chosen}
            onClick={create}
          >
            Create chart and open
          </Button>
        </div>
      </div>
    </div>
  );
}

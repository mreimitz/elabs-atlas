/**
 * DG-176: the chart editor's catalogue — what the picker offers, in the order brand-ui's own
 * catalogue groups it (RS-14): a category first (what the reader should see), then the chart,
 * then its direction (orientation, stacking, layout). A recipe is a preset: a category, a
 * chart, a direction and a head patch, with sample data, never a type of its own.
 *
 * Pure data; `chart-editor-dialog.tsx` reads it.
 */
import type { ChartType } from "./brand-blocks";
import type { ChartHead } from "./chart-head";

export type ChartCategoryId =
  "time" | "comparison" | "part" | "distribution" | "flow" | "single";

export interface ChartCategory {
  id: ChartCategoryId;
  label: string;
  hint: string;
}

export const CHART_CATEGORIES: readonly ChartCategory[] = [
  { id: "time", label: "Change over time", hint: "How a value moves" },
  { id: "comparison", label: "Comparison", hint: "Which is bigger" },
  { id: "part", label: "Part to whole", hint: "What makes up a total" },
  { id: "distribution", label: "Distribution", hint: "Where values cluster" },
  { id: "flow", label: "Flow & hierarchy", hint: "Stages and nesting" },
  { id: "single", label: "Single value", hint: "One number that matters" },
];

export interface ChartChoice {
  /** The picker's id (a type may appear with two meanings, e.g. columns and bars). */
  id: string;
  type: ChartType;
  label: string;
  hint: string;
  categories: readonly ChartCategoryId[];
  /** What the CSV needs. */
  data: string;
  /** Which direction settings apply. */
  orientation?: boolean;
  stacking?: boolean;
  multiples?: boolean;
  /** Head values the choice starts from. */
  head?: Partial<ChartHead>;
  /** A short "when to use" line. */
  when: string;
}

export const CHART_CHOICES: readonly ChartChoice[] = [
  {
    id: "line",
    type: "line",
    label: "Line",
    hint: "Values over time",
    categories: ["time"],
    data: "A date or period column, then one number column per series.",
    multiples: true,
    when: "Many periods, few series; the shape of the movement matters.",
  },
  {
    id: "area",
    type: "area",
    label: "Area",
    hint: "Volume over time",
    categories: ["time", "part"],
    data: "A period column, then one number column per series.",
    stacking: true,
    multiples: true,
    when: "The amount under the line matters, or stacked parts over time.",
  },
  {
    id: "bar",
    type: "bar",
    label: "Bar",
    hint: "Values by category",
    categories: ["comparison", "time", "part"],
    data: "A label column, then one number column per series.",
    orientation: true,
    stacking: true,
    multiples: true,
    when: "A handful of categories, exact comparison; columns for periods, bars for long labels.",
  },
  {
    id: "diverging-bar",
    type: "diverging-bar",
    label: "Diverging bar",
    hint: "Positive against negative",
    categories: ["comparison"],
    data: "A label column, then number columns; negatives extend the other way.",
    orientation: true,
    when: "Gains against losses, agree against disagree.",
  },
  {
    id: "dumbbell",
    type: "dumbbell",
    label: "Dumbbell",
    hint: "Two points per row",
    categories: ["comparison", "time"],
    data: "A label column, then exactly two number columns (before, after).",
    orientation: true,
    when: "Before and after, or the gap between two groups.",
  },
  {
    id: "dual-axis",
    type: "dual-axis",
    label: "Dual axis",
    hint: "Two scales, one chart",
    categories: ["time", "comparison"],
    data: "A period column, then two or more number columns; the head's y2 names the right-axis column.",
    when: "Two measures on different scales move together.",
  },
  {
    id: "stream",
    type: "stream",
    label: "Stream",
    hint: "Flowing stacked areas",
    categories: ["time"],
    data: "A period column, then one number column per series.",
    when: "Many series whose shares shift over time.",
  },
  {
    id: "bump",
    type: "bump",
    label: "Bump",
    hint: "Rank over time",
    categories: ["time", "comparison"],
    data: "A period column, then one rank or value column per series.",
    when: "Who leads, and how the order changes.",
  },
  {
    id: "candlestick",
    type: "candlestick",
    label: "Candlestick",
    hint: "Open, high, low, close",
    categories: ["time"],
    data: "A date column, then open, high, low and close columns.",
    when: "Trading ranges per period.",
  },
  {
    id: "calendar",
    type: "calendar",
    label: "Calendar",
    hint: "A value per day",
    categories: ["time"],
    data: "A date column (YYYY-MM-DD), then one number column.",
    when: "Daily activity over months.",
  },
  {
    id: "radar",
    type: "radar",
    label: "Radar",
    hint: "Profiles on spokes",
    categories: ["comparison"],
    data: "A metric column, then one number column per profile (0 to 100).",
    when: "A few profiles across five to eight metrics.",
  },
  {
    id: "heatmap",
    type: "heatmap",
    label: "Heatmap",
    hint: "A grid of intensity",
    categories: ["comparison", "distribution"],
    data: "A row label, a column label, then the value: one line per cell.",
    when: "Two dimensions, one measure; patterns rather than exact values.",
  },
  {
    id: "pie",
    type: "pie",
    label: "Pie",
    hint: "Shares of a total",
    categories: ["part"],
    data: "A label column, then one number column.",
    when: "Up to five parts, one clearly dominant.",
  },
  {
    id: "donut",
    type: "donut",
    label: "Donut",
    hint: "Shares with a centre",
    categories: ["part"],
    data: "A label column, then one number column.",
    head: { donut: true },
    when: "Shares, with the total or a key figure in the middle.",
  },
  {
    id: "treemap",
    type: "treemap",
    label: "Treemap",
    hint: "Nested areas",
    categories: ["part", "flow"],
    data: "A label column, then one number column (a group column before it nests).",
    when: "Many parts, sized by value.",
  },
  {
    id: "unit",
    type: "unit",
    label: "Unit (waffle)",
    hint: "Counted squares",
    categories: ["part"],
    data: "A label column, then one number column.",
    when: "Counts of people or things; one square per unit.",
  },
  {
    id: "waterfall",
    type: "waterfall",
    label: "Waterfall",
    hint: "Steps to a total",
    categories: ["flow", "part"],
    data: "A step column, then one number column (the change at each step).",
    orientation: true,
    when: "How a start becomes an end, step by step.",
  },
  {
    id: "funnel",
    type: "funnel",
    label: "Funnel",
    hint: "Stages that narrow",
    categories: ["flow"],
    data: "A stage column, then one number column.",
    orientation: true,
    when: "Conversion from one stage to the next.",
  },
  {
    id: "histogram",
    type: "histogram",
    label: "Histogram",
    hint: "Counts per bin",
    categories: ["distribution"],
    data: "A label column, then one number column: the values, binned for you.",
    orientation: true,
    when: "The shape of one measure's distribution.",
  },
  {
    id: "box",
    type: "box",
    label: "Box plot",
    hint: "Spread and median",
    categories: ["distribution"],
    data: "A group column, then one number column (one row per value).",
    orientation: true,
    when: "Comparing spreads across groups.",
  },
  {
    id: "strip",
    type: "strip",
    label: "Strip",
    hint: "Every value as a dot",
    categories: ["distribution"],
    data: "A group column, then one number column (one row per value).",
    orientation: true,
    when: "Small groups where each value should stay visible.",
  },
  {
    id: "scatter",
    type: "scatter",
    label: "Scatter",
    hint: "Two measures per point",
    categories: ["distribution", "comparison"],
    data: "An x number column, then one y number column per series.",
    when: "Is there a relation between two measures.",
  },
  {
    id: "scale",
    type: "scale",
    label: "Scale",
    hint: "Thresholds on a range",
    categories: ["comparison", "flow"],
    data: "Segments: a name, From, To, a tone (neutral, positive, warning, negative or a colour 1-12) and, optionally, Fill (hatch for stripes), one line each.",
    when: "Capacity, quotas, grades: where the thresholds sit on one axis and what happens beyond them.",
  },
  {
    id: "kpi",
    type: "kpi",
    label: "Key figures",
    hint: "Big numbers",
    categories: ["single"],
    data: "A label column, then one number column: one line per figure.",
    when: "The one to four numbers the section is about.",
  },
];

export const chartChoice = (id: string) =>
  CHART_CHOICES.find((c) => c.id === id) ?? null;

export interface ChartRecipe {
  id: string;
  label: string;
  hint: string;
  choice: string;
  head: Partial<ChartHead>;
  csv: string;
  title: string;
}

export const CHART_RECIPES: readonly ChartRecipe[] = [
  {
    id: "highlighted-columns",
    label: "Highlighted columns",
    hint: "One column stands out",
    choice: "bar",
    title: "Quarterly revenue",
    head: {
      hero: "Q4",
      series: [{ key: "Revenue", labels: "outside" }],
      legend: { show: false, position: "top", layout: "row" },
    },
    csv: "Quarter,Revenue\nQ1,42\nQ2,48\nQ3,51\nQ4,67",
  },
  {
    id: "ranked-bars",
    label: "Ranked bars",
    hint: "Longest first",
    choice: "bar",
    title: "Top regions",
    head: {
      direction: {
        orientation: "horizontal",
        stacking: "none",
        layout: "single",
      },
      sort: "desc",
      series: [{ key: "Share", labels: "outside" }],
      legend: { show: false, position: "top", layout: "row" },
    },
    csv: "Region,Share\nNorth America,38\nEurope,29\nAsia Pacific,21\nLatin America,8\nMiddle East,4",
  },
  {
    id: "line-with-events",
    label: "Line with events",
    hint: "A note on the turning point",
    choice: "line",
    title: "Monthly active users",
    head: {
      notes: [{ at: { category: "Jul" }, text: "Launch", arrow: true }],
      legend: { show: false, position: "top", layout: "row" },
    },
    csv: "Month,Users\nJan,12\nFeb,13\nMar,13\nApr,14\nMay,15\nJun,15\nJul,21\nAug,24\nSep,26",
  },
  {
    id: "area-threshold",
    label: "Area against a threshold",
    hint: "A reference line",
    choice: "area",
    title: "Response time",
    head: {
      reference: [{ value: 200, label: "SLA", style: "dashed" }],
      legend: { show: false, position: "top", layout: "row" },
    },
    csv: "Week,ms\nW1,140\nW2,160\nW3,210\nW4,190\nW5,170\nW6,230\nW7,180",
  },
  {
    id: "donut-total",
    label: "Donut with total",
    hint: "Shares around a centre",
    choice: "donut",
    title: "Spend by channel",
    head: { donut: true },
    csv: "Channel,Spend\nSearch,45\nSocial,25\nEmail,18\nEvents,12",
  },
  {
    id: "stacked-mix",
    label: "Stacked mix",
    hint: "Parts per period",
    choice: "bar",
    title: "Revenue mix",
    head: {
      direction: {
        orientation: "vertical",
        stacking: "stacked",
        layout: "single",
      },
    },
    csv: "Year,Cloud,Services,Licences\n2023,20,15,30\n2024,32,16,24\n2025,45,18,16",
  },
  {
    id: "overage-scale",
    label: "Overage scale",
    hint: "Capacity, thresholds, a stop",
    choice: "scale",
    title: "The overage scale",
    head: {
      markers: [{ at: 80 }, { at: 90 }, { at: 100 }],
      bracket: {
        from: 80,
        to: 100,
        label: "Notifications to the Service Account Owner",
      },
      stop: { at: 1000, label: "10x: the system stops" },
      break: { after: 100 },
      ticks: [
        { at: 0, label: "0" },
        { at: 100, label: "100%" },
        { at: 1000, label: "10x purchased" },
      ],
      unit: "%",
      method:
        "Starter has no overage: it stops at 100%. Axis broken between 100% and 10x.",
    },
    csv: 'Segment,From,To,Tone\nPurchased capacity,0,100,positive\n"Overage: usage continues, billed monthly in arrears",100,1000,warning',
  },
  {
    id: "kpi-cards",
    label: "Key figures",
    hint: "Three big numbers",
    choice: "kpi",
    title: "",
    head: {},
    csv: "Figure,Value\nCustomers,1240\nNet retention,118\nUptime,99.98",
  },
];

/** The sample CSV a chart choice starts with when the block has no data yet. */
export function sampleCsv(choice: ChartChoice): string {
  switch (choice.type) {
    case "scatter":
      return "Spend,Leads\n10,4\n20,7\n30,9\n40,14\n55,16";
    case "candlestick":
      return "Date,Open,High,Low,Close\n2026-01-05,100,108,97,105\n2026-01-06,105,110,101,103\n2026-01-07,103,112,102,111";
    case "calendar":
      return "Date,Count\n2026-03-02,3\n2026-03-03,5\n2026-03-04,2\n2026-03-05,8\n2026-03-06,4";
    case "dumbbell":
      return "Team,2025,2026\nSales,54,61\nSupport,47,58\nProduct,60,63";
    case "histogram":
      return "Sample,Value\n1,3\n2,5\n3,5\n4,6\n5,7\n6,7\n7,7\n8,8\n9,9\n10,11\n11,12";
    case "box":
    case "strip":
      return "Group,Value\nA,3\nA,5\nA,7\nA,12\nB,4\nB,6\nB,8\nB,9\nC,2\nC,6\nC,10";
    case "radar":
      return "Metric,Plan A,Plan B\nSpeed,70,50\nCost,40,80\nScale,80,60\nSupport,60,70\nSecurity,80,80";
    case "heatmap":
      return "Day,Slot,Count\nMon,Morning,2\nMon,Noon,6\nMon,Evening,4\nTue,Morning,3\nTue,Noon,7\nTue,Evening,5\nWed,Morning,1\nWed,Noon,8\nWed,Evening,6";
    case "waterfall":
      return "Step,Change\nStart,100\nNew deals,40\nChurn,-15\nUpsell,12\nEnd,137";
    case "funnel":
      return "Stage,Count\nVisits,1200\nSign-ups,480\nTrials,210\nCustomers,64";
    case "treemap":
      return "Product,Revenue\nAnalytics,48\nIntegration,22\nAutomation,17\nTraining,9";
    case "unit":
      return "Group,Count\nPaid,42\nTrial,18\nChurned,6";
    case "dual-axis":
      return "Month,Revenue,Margin\nJan,40,21\nFeb,44,22\nMar,52,24\nApr,49,23";
    case "bump":
      return "Year,Alpha,Beta,Gamma\n2023,1,2,3\n2024,2,1,3\n2025,3,1,2";
    case "stream":
      return "Year,Cloud,Services,Licences\n2022,10,15,30\n2023,20,15,28\n2024,32,16,24\n2025,45,18,16";
    case "kpi":
      return "Figure,Value\nCustomers,1240\nNet retention,118";
    case "scale":
      return "Segment,From,To,Tone\nIncluded,0,100,positive\nOverage,100,250,warning";
    case "pie":
    case "donut":
      return "Channel,Spend\nSearch,45\nSocial,25\nEmail,18\nEvents,12";
    case "line":
    case "area":
      return "Month,Value\nJan,12\nFeb,15\nMar,14\nApr,19\nMay,23\nJun,22";
    default:
      return "Category,Value\nA,42\nB,48\nC,51\nD,67";
  }
}

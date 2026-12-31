/** Types of chart-schema.mjs: constants, form catalogue and limits of the chart format (DG-554). */
export declare const CHART_VERSION: 1;

export interface ChartLimits {
  readonly bytes: number;
  readonly rows: number;
  readonly columns: number;
  readonly cell: number;
  readonly computed: number;
  readonly formula: number;
  readonly series: number;
  readonly marks: number;
  readonly picks: number;
  readonly parts: number;
  readonly partRows: number;
  readonly steps: number;
  readonly tableColumns: number;
  readonly lineValues: number;
  readonly label: number;
  readonly text: number;
  readonly narration: number;
  readonly design: number;
  readonly designDepth: number;
}
export declare const CHART_LIMITS: ChartLimits;
export type ChartLimit = keyof ChartLimits;

export type ChartDiagnosticCode =
  | "yaml-syntax"
  | "yaml-duplicate-key"
  | "yaml-unsupported"
  | "not-a-chart"
  | "unsupported-version"
  | "unknown-prop"
  | "missing-prop"
  | "wrong-type"
  | "not-in-enum"
  | "out-of-range"
  | "bad-id"
  | "duplicate-id"
  | "unknown-form"
  | "form-not-buildable"
  | "duplicate-column"
  | "bad-row"
  | "rows-not-loaded"
  | "bad-cell"
  | "bad-formula"
  | "unknown-column"
  | "unknown-column-kind"
  | "bad-column-type"
  | "bad-encoding"
  | "bad-parts"
  | "unknown-reference"
  | "rule-needs-reference"
  | "rule-needs-tree"
  | "unknown-placeholder"
  | "unsafe-design"
  | "capacity-exceeded";
export declare const CHART_DIAGNOSTIC_CODES: readonly ChartDiagnosticCode[];
/** DG-593: the codes only chart-table-rows.mjs gives. */
export type ChartRowsDiagnosticCode =
  "column-not-readable" | "table-not-possible";
export declare const CHART_ROWS_DIAGNOSTIC_CODES: readonly ChartRowsDiagnosticCode[];

export declare const ID_PATTERN: RegExp;
export declare const COLUMN_KEY_PATTERN: RegExp;
export declare const TABLE_REF_PATTERN: RegExp;

export type ColumnType = "date" | "number" | "text";
/** DG-559: how a number column is written: 1234, 1,234 or 1.2K. */
export type NumberFormat = "plain" | "grouped" | "short";
/** DG-559: how much of a date a date column writes. */
export type DateFormat = "day" | "month" | "quarter" | "year";
/** DG-559: the languages a chart can be written in. */
export type ChartLanguage = "en" | "de" | "fr" | "es" | "it" | "pt" | "nl";
export type PanelOrder = "data" | "lowest-last-first" | "highest-last-first";
export type MarkKind = "reference-line" | "range" | "note" | "target";
export type RangeAxis = "x" | "y";
export type MarkShade = "off" | "below" | "above" | "good-above" | "good-below";
export type EmphasisMode = "rule" | "pick" | "off";
export type EmphasisRule =
  | "furthest-below-reference"
  | "highest-last"
  | "largest-change"
  | "largest"
  | "smallest"
  | "latest"
  | "largest-driver";
export type PartKind = "figure" | "chart" | "text";
export type FigureWidth = "quarter" | "third" | "half";
export type ChartPartWidth =
  "quarter" | "third" | "half" | "two-thirds" | "three-quarters" | "full";
export type PartWidth = ChartPartWidth;
/** How tall a chart part is drawn (DG-562); absent: medium. */
export type PartHeight = "short" | "medium" | "tall";
/** The forms a chart part may draw instead of the chart's own (DG-562). */
export type PartChartForm =
  "line" | "columns" | "bars" | "table-with-small-charts";
export type TextPartWidth = "third" | "half" | "full";
export type PhoneMode = "show" | "hide";
/** A narrow size with settings of its own (DG-562). */
export type ChartSize = "column" | "phone";
export type SizeList = "order" | "beside" | "stacked";
export type TextSlot = "headline" | "subheader" | "note" | "source" | "byline";
export type FrameSwitch = "download" | "logo";
export type FrameText = TextSlot | FrameSwitch;
export interface FrameTextSlot {
  text: string;
  show: boolean;
}
export type FrameTexts = Record<TextSlot, FrameTextSlot> &
  Record<FrameSwitch, { show: boolean }> & {
    /** For screen readers only, never drawn (DG-561); "" when the chart has none. */
    description: { text: string };
  };
export type FigureValue =
  | "below-count"
  | "lowest-last"
  | "highest-last"
  | "average-last"
  | "largest-gain"
  | "latest"
  | "change"
  | "peak"
  | "total"
  | "low"
  | "gap"
  | "contributor";
export type ChartPlaceholder =
  | "series.count"
  | "reference.value"
  | "reference.label"
  | "below.count"
  | "lowest.name"
  | "lowest.value"
  | "highest.name"
  | "highest.value"
  | "average.last"
  | "gain.name"
  | "gain.value"
  | "emphasis.name"
  | "emphasis.value"
  | "emphasis.at"
  | "largest.name"
  | "largest.value"
  | "largest.at"
  | "smallest.name"
  | "smallest.value"
  | "smallest.at"
  | "latest.name"
  | "latest.value"
  | "latest.at"
  | "change.text"
  | "change.value"
  | "change.percent"
  | "change.from"
  | "gap.text"
  | "gap.value"
  | "contributor.name"
  | "contributor.value"
  | "contributor.share"
  | "values.count"
  | "values.below"
  | "driver.name"
  | "driver.effect"
  | "driver.top";
/** DG-563: a panel title also names its panel. */
export type PanelPlaceholder = ChartPlaceholder | "panel.name";

export declare const COLUMN_TYPES: readonly ColumnType[];
export declare const NUMBER_FORMATS: readonly NumberFormat[];
export declare const DATE_FORMATS: readonly DateFormat[];
export declare const FORMAT_DECIMALS: number;
export declare const CHART_LANGUAGES: readonly ChartLanguage[];
export declare const PANEL_COLUMNS_MAX: number;
export declare const PANEL_ORDERS: readonly PanelOrder[];
export declare const MARK_KINDS: readonly MarkKind[];
export declare const RANGE_AXES: readonly RangeAxis[];
export declare const MARK_SHADES: readonly MarkShade[];
export declare const EMPHASIS_MODES: readonly EmphasisMode[];
export declare const EMPHASIS_RULES: readonly EmphasisRule[];
export declare const POINT_RULES: readonly EmphasisRule[];
export declare const TREE_RULES: readonly EmphasisRule[];
export declare const VALUE_DRAWS: readonly string[];
export declare const PART_KINDS: readonly PartKind[];
export declare const PART_WIDTHS: {
  readonly figure: readonly FigureWidth[];
  readonly chart: readonly ChartPartWidth[];
  readonly text: readonly TextPartWidth[];
};
export declare const PART_DEFAULT_WIDTH: {
  readonly figure: FigureWidth;
  readonly chart: ChartPartWidth;
  readonly text: TextPartWidth;
};
export declare const PART_HEIGHTS: readonly PartHeight[];
export declare const PHONE_MODES: readonly PhoneMode[];
export declare const CHART_SIZES: readonly ChartSize[];
export declare const SIZE_LISTS: readonly SizeList[];
export declare const TEXT_SLOTS: readonly TextSlot[];
export declare const FRAME_SWITCHES: readonly FrameSwitch[];
export declare const FRAME_TEXTS: readonly FrameText[];
export declare const PART_COLUMNS: { readonly [width in PartWidth]: number };
export declare const PARTS_PER_ROW: number;
export declare const SMALL_CHART_WIDTHS: readonly ChartPartWidth[];
export declare const PART_CHART_FORMS: readonly PartChartForm[];
/** The parts in rows of twelve columns, in reading order (DG-562). */
export declare function partRows<T>(parts: readonly T[]): T[][];
/** The height of a row of `partRows`; null for a row without a chart part (DG-562). */
export declare function rowHeight(
  row: readonly { kind: string; height?: PartHeight }[],
): PartHeight | null;
export declare function normalFrameText(text: unknown): FrameTexts;
export declare function frameTextSource(
  text: FrameTexts,
): Partial<Record<FrameText | "description", Partial<FrameTextSlot>>>;
export declare const FIGURE_VALUES: readonly FigureValue[];
/** The figure values about one series, named in the figure's `series` (DG-562). */
export declare const SERIES_FIGURE_VALUES: readonly FigureValue[];
export declare const CHART_PLACEHOLDERS: readonly ChartPlaceholder[];
export declare const PANEL_PLACEHOLDERS: readonly PanelPlaceholder[];
export declare const PLACEHOLDER_PATTERN: RegExp;
export declare function placeholdersIn(text: unknown): string[];

export type ChartQuestionId =
  | "change"
  | "compare"
  | "goal"
  | "whole"
  | "drivers"
  | "spread"
  | "pattern"
  | "flow"
  | "place"
  | "number";
export interface ChartQuestion {
  readonly id: ChartQuestionId;
  readonly label: string;
}
export declare const CHART_QUESTIONS: readonly ChartQuestion[];

export interface ChartForm {
  readonly id: string;
  readonly label: string;
  readonly questions: readonly ChartQuestionId[];
  /** The form is drawn today: by a chart type of the document chart block, as cards or as a table. */
  readonly buildable: boolean;
  /**
   * That chart type, `CARD_DRAWS` for a key-figure card form (drawn by the chart sheet's own
   * cards) or `TABLE_DRAWS` for the table form (the sheet's own table); null when the form is
   * not buildable.
   */
  readonly draws: string | null;
  /** A key-figure card form (DG-562): measures and cards instead of an encoding. */
  readonly card: boolean;
  /** A source naming this form is accepted: the form is drawn. */
  readonly valid: boolean;
  /** The reader's question a card form states; null for the other forms. */
  readonly asks: string | null;
}
/** What a key-figure card form `draws`: the chart sheet's own cards. */
export declare const CARD_DRAWS: "card";
/** What the table form `draws`: the chart sheet's own table, one row per name (DG-564). */
export declare const TABLE_DRAWS: "table";
/** What the driver tree form draws: the chart sheet's own tree of cards (DG-565). */
export declare const TREE_DRAWS: "tree";
/** What the plain tree form draws: the sheet's tree of cards without arithmetic (DG-565 D). */
export declare const HIERARCHY_DRAWS: "hierarchy";
/** What the flow form draws: bands between stages, one row per link (DG-565 part D). */
export declare const FLOW_DRAWS: "sankey";
/** What the network form draws: names joined by links, one row per link (DG-565 part D). */
export declare const NETWORK_DRAWS: "network";
export declare const CHART_FORMS: readonly ChartForm[];
/** The key-figure card forms, in catalogue order. */
export declare const CHART_CARD_FORMS: readonly ChartForm[];
export declare function chartForm(id: unknown): ChartForm | null;
/** DG-563: whether a form's drawing sets one value apart, not only whole series. */
export declare function setsValuesApart(id: unknown): boolean;
export declare const PANEL_DRAWS: readonly string[];
export declare function drawsPanels(id: unknown): boolean;
export declare function drawsBaseline(id: unknown): boolean;
export declare function formsForQuestion(
  questionId: ChartQuestionId,
): ChartForm[];

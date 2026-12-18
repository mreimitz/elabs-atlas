/**
 * DG-557: what the marks of a drawn bar chart stand for, for whoever points at one (the comments
 * on a chart placed in a document, `src/interaction/document-targets.ts`). The chart is an asset
 * of its own, so its data is not in the document that places it; the drawing says it instead.
 *
 * It is written into the drawing (`CHART_PARTS` on a group without ink) and not held beside it,
 * because the paged view shows copies of the drawn elements.
 *
 * React free and free of the chart library.
 */

/** A drawn chart's parts by name; a mark stands for each value that is not null, in order. */
export interface ChartParts {
  /** A category that cannot be named (two rows of one name, no name) is undefined. */
  readonly categories: readonly (string | undefined)[];
  readonly series: readonly {
    readonly name: string;
    readonly values: readonly (number | null)[];
  }[];
}

export const CHART_PARTS = "data-chart-parts";

/** More bars than this are too thin to point at: a comment goes on the chart as a whole. */
const MOST_CATEGORIES = 400;

/** The attribute's value for a drawing, or null where its bars are not told apart. */
export function writeChartParts(parts: ChartParts): string | null {
  if (parts.categories.length > MOST_CATEGORIES) return null;
  return JSON.stringify({
    categories: parts.categories.map((name) => name ?? null),
    series: parts.series.map(({ name, values }) => ({
      name,
      gaps: values.flatMap((value, at) => (value === null ? [at] : [])),
    })),
  });
}

const isText = (value: unknown): value is string => typeof value === "string";

function readParts(text: string | null): ChartParts | null {
  try {
    const { categories, series } = JSON.parse(text ?? "") as {
      categories: unknown[];
      series: { name: unknown; gaps: unknown[] }[];
    };
    if (!series.every(({ name }) => isText(name))) return null;
    return {
      categories: categories.map((name) => (isText(name) ? name : undefined)),
      series: series.map(({ name, gaps }) => ({
        name: name as string,
        values: categories.map((_, at) => (gaps.includes(at) ? null : 1)),
      })),
    };
  } catch {
    return null;
  }
}

/** The bar drawings inside `figure` that say what their marks stand for, in reading order. */
export function drawnChartParts(
  figure: Element,
): { drawing: Element; parts: ChartParts }[] {
  return Array.from(figure.querySelectorAll(`[${CHART_PARTS}]`)).flatMap(
    (element) => {
      const drawing = element.closest("svg");
      const parts = readParts(element.getAttribute(CHART_PARTS));
      return drawing && parts ? [{ drawing, parts }] : [];
    },
  );
}

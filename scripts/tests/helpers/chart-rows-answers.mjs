/** DG-593: what the rows route answers for `TABLE_CHART`, as the browser client hands it on. */
import { TABLE_CHART } from "./table-chart.mjs";

export const CHART_DOC = "55555555-5555-4555-8555-555555555555";
export const CHART_REVISION = "66666666-6666-4666-8666-666666666666";
export const CHART_PUBLICATION = "77777777-7777-4777-8777-777777777777";

export const rowsAnswer = (regions = { North: 61, South: 87 }, more = {}) => ({
  status: "rows",
  table: {
    columns: [
      { key: "region", type: "text", label: "Region" },
      { key: "share", type: "number", label: "Share" },
    ],
    views: [],
  },
  rows: Object.entries(regions).map(([region, share]) => ({
    cells: { region, share },
  })),
  people: {},
  linkedColumns: {},
  personOrigins: { region: "none", share: "none" },
  hiddenColumns: [],
  closedLinks: [],
  leftOut: [],
  leavesForReaders: [],
  rowsVersion: 4,
  ...more,
});

/** What the version in Public holds: a chart with its own rows. */
export const PUBLISHED_CHART = JSON.stringify({
  ...JSON.parse(TABLE_CHART),
  data: {
    columns: [
      { key: "region", type: "text" },
      { key: "share", type: "number" },
    ],
    rows: [["Westfold", 40]],
  },
});

/**
 * A client whose reads the test sees. `answer` is the route's answer, an Error to throw, or a
 * function of the call's number that returns either (or a promise).
 */
export function chartClient(
  answer = rowsAnswer(),
  published = PUBLISHED_CHART,
) {
  const calls = [];
  const snapshots = [];
  return {
    calls,
    snapshots,
    readChartRows: async (documentId, shown, signal) => {
      calls.push({ documentId, shown, signal });
      const next =
        typeof answer === "function" ? await answer(calls.length) : answer;
      if (next instanceof Error) throw next;
      return next;
    },
    getPublicationSnapshot: async (id) => {
      snapshots.push(id);
      return { snapshot: { root: { yaml: published } } };
    },
  };
}

/**
 * `TABLE_CHART` with its names read as days, drawn as a line: a name that is no day leaves its row
 * out, and a value that is no number leaves a break.
 */
export const DATED_CHART = (() => {
  const doc = JSON.parse(TABLE_CHART);
  doc.form = "line";
  doc.data.table.columns[0].type = "date";
  return JSON.stringify(doc);
})();

/** `chart` with a column it can do without, and the route's answer that closes that column. */
export function withClosedColumn(chart = TABLE_CHART, answer = rowsAnswer()) {
  const doc = JSON.parse(chart);
  doc.data.table.columns.push({ key: "extra", type: "number" });
  return {
    text: JSON.stringify(doc),
    answer: {
      ...answer,
      table: {
        ...answer.table,
        columns: [
          ...answer.table.columns,
          { key: "extra", type: "number", label: "Extra" },
        ],
      },
      personOrigins: { ...answer.personOrigins, extra: "none" },
      hiddenColumns: ["extra"],
    },
  };
}

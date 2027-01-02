/**
 * DG-557: the charts an approval would publish or show (`ApprovalCharts`), as the browser reads
 * them for the submitted text of a review and for a document of a folder publication: the strict
 * parser, how two parts of one answer go together, and what the text's place of a chart says.
 * DG-593: a chart that takes its rows from a table and is published with the request shows the
 * rows that go out, read per chart; the sentences are labels here, put together in
 * `approval-chart-rows.ts` (`client.ts` imports this module, so it must not reach the store).
 * React free; `approval-charts-view.tsx` reads and draws.
 */
import { documentBodyModel } from "./document-embeds";
import {
  array,
  boolean,
  integer,
  ManagedResponseError,
  nullable,
  oneOf,
  shape,
  string,
  uuid,
} from "./guards";

export const APPROVAL_CHART_STATES = [
  "published-with-this",
  "already-published",
  "not-published",
  "cannot-be-shown",
  "not-loaded",
] as const;
export type ApprovalChartState = (typeof APPROVAL_CHART_STATES)[number];

/** The chart a `published-with-this` or `already-published` place names. */
export interface ApprovalChartRevision {
  documentId: string;
  revisionId: string;
  contentHash: string;
  yaml: string;
}
export interface ApprovalChart {
  /** The place among the charts the text shows, from 0. */
  position: number;
  state: ApprovalChartState;
  /** It takes its rows from a table; the answer never carries them. */
  readsTable: boolean;
  /** Given exactly in the two published states; a neutral place has only its position. */
  chart: ApprovalChartRevision | null;
}
/** `components.schemas.ApprovalCharts`. */
export interface ApprovalCharts {
  charts: readonly ApprovalChart[];
  total: number;
  /** The position to ask again from, or null when every chart is loaded. */
  next: number | null;
  alongCharts: number;
  /** What the approval sends back; null for a folder publication and for a mere author. */
  publishedChartsDigest: string | null;
}

const CHART_MEMBERS = [
  "documentId",
  "revisionId",
  "contentHash",
  "yaml",
] as const;
const MAX_CHARTS = 10_000;

function parseApprovalChart(value: unknown, where: string): ApprovalChart {
  const v = shape(
    value,
    where,
    ["position", "state", "readsTable"],
    CHART_MEMBERS,
  );
  const state = oneOf(v.state, `${where}.state`, APPROVAL_CHART_STATES);
  const named =
    state === "published-with-this" || state === "already-published";
  // The four are given together, exactly in the two published states.
  for (const key of CHART_MEMBERS)
    if (key in v !== named) throw new ManagedResponseError(`${where}.${key}`);
  return {
    position: integer(v.position, `${where}.position`, 0, MAX_CHARTS),
    state,
    readsTable: boolean(v.readsTable, `${where}.readsTable`),
    chart: named
      ? {
          documentId: uuid(v.documentId, `${where}.documentId`),
          revisionId: uuid(v.revisionId, `${where}.revisionId`),
          contentHash: string(v.contentHash, `${where}.contentHash`, {
            max: 71,
            pattern: /^sha256:[a-f0-9]{64}$/,
          }),
          yaml: string(v.yaml, `${where}.yaml`, { max: 2_097_152 }),
        }
      : null,
  };
}

export function parseApprovalCharts(
  value: unknown,
  where = "ApprovalCharts",
): ApprovalCharts {
  const v = shape(value, where, [
    "charts",
    "total",
    "next",
    "alongCharts",
    "publishedChartsDigest",
  ]);
  return {
    charts: array(v.charts, `${where}.charts`, MAX_CHARTS, parseApprovalChart),
    total: integer(v.total, `${where}.total`, 0, Number.MAX_SAFE_INTEGER),
    next: nullable(v.next, `${where}.next`, (next, at) =>
      integer(next, at, 1, Number.MAX_SAFE_INTEGER),
    ),
    alongCharts: integer(
      v.alongCharts,
      `${where}.alongCharts`,
      0,
      Number.MAX_SAFE_INTEGER,
    ),
    publishedChartsDigest: nullable(
      v.publishedChartsDigest,
      `${where}.publishedChartsDigest`,
      (digest, at) =>
        string(digest, at, { max: 64, pattern: /^[a-f0-9]{64}$/ }),
    ),
  };
}

/**
 * `shown` with the part read from `shown.next`, or null when the part is of another state of the
 * charts: its fingerprint or its counts differ. The two are then never combined. A folder
 * publication has no fingerprint, so there only the counts can tell.
 */
export function withPart(
  shown: ApprovalCharts,
  part: ApprovalCharts,
): ApprovalCharts | null {
  if (
    part.publishedChartsDigest !== shown.publishedChartsDigest ||
    part.total !== shown.total ||
    part.alongCharts !== shown.alongCharts
  )
    return null;
  const from = shown.next ?? shown.total;
  return {
    ...part,
    charts: [
      ...shown.charts.filter((entry) => entry.position < from),
      ...part.charts.filter((entry) => entry.position >= from),
    ],
  };
}

/** How many charts of `answer` are not loaded yet. */
export const notLoaded = (answer: ApprovalCharts): number =>
  answer.charts.filter((entry) => entry.state === "not-loaded").length;

/** What the place where the charts are drawn tells: one read, from its start to its end. */
export interface ChartsReport {
  /**
   * `unseen`: the answer is there, but the text's source is on screen; `refused`: a 404;
   * `left`: gone from the screen before the answer came.
   */
  status: "loading" | "shown" | "unseen" | "failed" | "refused" | "left";
  /** The fingerprint of the shown answer. */
  digest: string | null;
  /** How many charts of the shown answer are not loaded. */
  notShown: number;
}

/** What a reviewer was shown of one proposal's charts, for its approval. */
export interface ShownCharts {
  /** The read on screen: `loading` holds Approve. */
  status: "loading" | "failed" | "none";
  /** The fingerprint of the last answer that was shown; every approval sends it. */
  digest: string | null;
  notShown: number;
  /** The server stopped an approval since then. */
  stopped: boolean;
}

export const NO_SHOWN_CHARTS: ShownCharts = {
  status: "none",
  digest: null,
  notShown: 0,
  stopped: false,
};

/**
 * `held` after `report`. The last fingerprint shown is kept whatever is opened, left or read
 * again: an old one only makes the server stop the approval once more. A newer shown answer
 * replaces it. A read that failed after a stopped approval releases it, and the reader is told:
 * the charts cannot be looked at again, and the old fingerprint would be refused for ever.
 */
export function shownAfter(
  held: ShownCharts,
  { status, digest, notShown }: ChartsReport,
): ShownCharts {
  switch (status) {
    case "shown":
      return { ...NO_SHOWN_CHARTS, digest, notShown };
    case "loading":
      return { ...held, status };
    case "unseen":
      return { ...held, status: "none" };
    case "left":
      return held.status === "loading" ? { ...held, status: "none" } : held;
    case "failed":
    case "refused":
      return held.stopped && held.digest !== null
        ? { ...NO_SHOWN_CHARTS, status: "failed" }
        : { ...held, status: status === "failed" ? "failed" : "none" };
  }
}

export const APPROVAL_CHART_LABELS = {
  region: "Charts in this text",
  loading: "Loading the charts…",
  /** In the chart's place, while the answer is on its way. */
  placeLoading: "This chart is loading.",
  placeFailed: "This chart could not be loaded.",
  notPublished: "Readers will see no chart here.",
  cannotBeShown: "This chart cannot be shown.",
  placeNotLoaded: "This chart is not loaded yet.",
  readsTable:
    "This chart takes its numbers from a table. They are not shown here.",
  readersSee: "Readers will see these rows.",
  newerRows: "The table has newer rows. They are not part of this request.",
  cannotPublish: "This chart cannot be published like this.",
  noRows: "This request holds no rows for this chart.",
  /** Names the place of one chart whose rows are read. */
  place: "Chart",
  rowsUnavailable: "The rows of this chart cannot be shown.",
  tableClosed: "You cannot open this table, so the rows are not shown.",
  /** True for every place without a chart, where the text cannot tell which state is whose. */
  noChart: "No chart is shown here.",
  failed: "The charts could not be loaded.",
  moreFailed: "More charts could not be loaded.",
  restarting: "The charts changed. Loading them again from the start…",
  restarted: "The charts changed, so they were loaded again from the start.",
  remaining: (n: number) =>
    n === 1 ? "1 chart is not loaded yet." : `${n} charts are not loaded yet.`,
  along: (n: number) =>
    n === 1
      ? "Documents published along with this bring 1 more chart."
      : `Documents published along with this bring ${n} more charts.`,
  more: "Load more",
  retry: "Try again",
  /** Beside Approve. */
  waiting: "You can approve once the charts are loaded.",
  approveWithout: "You can approve without seeing the charts.",
  notShown: (n: number) =>
    n === 1
      ? "1 chart has not been shown yet."
      : `${n} charts have not been shown yet.`,
  /** After a refusal of an approval that named the charts: the server does not say what it was. */
  changedSince:
    "Something changed since you looked, so nothing was published. Reload to look again. Your comment is kept.",
} as const;

const SENTENCES: Partial<Record<ApprovalChartState, string>> = {
  "not-published": APPROVAL_CHART_LABELS.notPublished,
  "cannot-be-shown": APPROVAL_CHART_LABELS.cannotBeShown,
  "not-loaded": APPROVAL_CHART_LABELS.placeNotLoaded,
};

/** The chart ID a reference as written names (`ws/<id>`), lower case as the answer writes it. */
export function chartIdOf(ref: string): string | null {
  return (
    /^ws\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/i
      .exec(ref)?.[1]
      ?.toLowerCase() ?? null
  );
}

/**
 * The IDs of the saved charts `stored` places outside `converted` (drawn without any answer), in
 * the order the answer counts them: by where the text first names each one.
 */
export function placedChartIds(
  stored: string,
  converted: ReadonlyMap<string, string>,
): string[] {
  const model = documentBodyModel(stored, null);
  const ids = new Set<string>();
  for (const entry of model.embeds) {
    const ref = model.requests.get(entry.offset)?.ref;
    if (entry.directive !== "chart-asset" || !ref || converted.has(ref))
      continue;
    const id = chartIdOf(ref);
    if (id) ids.add(id);
  }
  const named = stored.toLowerCase();
  const at = (id: string) => named.indexOf(`ws/${id}`);
  return [...ids].sort((a, b) => at(a) - at(b));
}

/** A chart whose rows go out with the request: the chart they are kept under, and its text. */
export interface RowsPlace {
  documentId: string;
  yaml: string;
}

/** What the place of one chart shows: the chart's text, its rows, or one plain sentence. */
export type ChartPlace =
  { yaml: string } | { sentence: string } | { rows: RowsPlace };

/**
 * What each placed chart (`ids`, `placedChartIds`) shows. A chart the answer names is matched by
 * its ID. A neutral entry has only a position, and the answer may count a chart the text names in
 * another way, so a position says whose place it is only when the text places exactly the charts
 * the answer counts, with every named one where its position says (`sameText` false: the answer
 * is of a merged text, whose order is not known here). Otherwise, when the places without a chart
 * are as many as the neutral entries and those are all of one state, each says its sentence; any
 * other place without a chart says the one that holds for every state.
 */
export function chartPlaces(
  ids: readonly string[],
  answer: ApprovalCharts,
  sameText = true,
  /** The answer is of a request, whose own rows can be asked for. */
  request = false,
): ReadonlyMap<string, ChartPlace> {
  const byId = new Map<string, ApprovalChart>();
  const neutral: ApprovalChartState[] = [];
  for (const entry of answer.charts)
    if (entry.chart) byId.set(entry.chart.documentId.toLowerCase(), entry);
    else neutral.push(entry.state);
  const exact =
    sameText &&
    ids.length === answer.total &&
    answer.charts.length === answer.total &&
    answer.charts.every(
      (entry, index) =>
        entry.position === index &&
        (!entry.chart || entry.chart.documentId.toLowerCase() === ids[index]),
    );
  const unnamed = ids.filter((id) => !byId.has(id)).length;
  const only =
    unnamed === neutral.length && new Set(neutral).size === 1
      ? neutral[0]!
      : null;
  const places = new Map<string, ChartPlace>();
  ids.forEach((id, index) => {
    const named = byId.get(id);
    if (named?.chart) {
      const { documentId, yaml } = named.chart;
      places.set(
        id,
        !named.readsTable
          ? { yaml }
          : // A chart already published takes no rows with this request.
            request && named.state === "published-with-this"
            ? { rows: { documentId, yaml } }
            : { sentence: APPROVAL_CHART_LABELS.readsTable },
      );
      return;
    }
    const state = exact ? answer.charts[index]!.state : only;
    places.set(id, {
      sentence: (state && SENTENCES[state]) ?? APPROVAL_CHART_LABELS.noChart,
    });
  });
  return places;
}
